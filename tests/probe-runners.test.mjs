import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeCatalogModels,
  parseAgyModelsText,
  parseCodexConfigToml,
  parseOrcaAccountsJson,
} from '../src/node/orca-context.mjs';
import {
  buildAgyArgs,
  buildClaudeArgs,
  buildCodexArgs,
  buildMinimalEnv,
  executeProbePool,
  isRetryableError,
  parseAgyJsonOutput,
  parseClaudeJsonOutput,
  parseCodexJsonl,
  runTraceOneApiProbe,
  validateBaseUrl,
} from '../src/node/probe-runners.mjs';

test('CLI arg builders enforce read-only isolation, placeholder stripping, and agy effort/flag rules', () => {
  const codex = buildCodexArgs({ model: 'gpt-6.2-astra', effort: 'low', workDir: '/tmp/w', outFile: '/tmp/w/o.txt' });
  assert.ok(codex.includes('--ignore-user-config'));
  assert.ok(codex.includes('--ephemeral'));
  assert.equal(codex.at(-1), '-');

  const claudeValid = buildClaudeArgs({ model: 'claude-opus-5.5', effort: 'high' });
  assert.ok(claudeValid.includes('--model'));
  assert.ok(!claudeValid.includes('--bare'));

  const agyEmbedded = buildAgyArgs({ prompt: 'Hello', model: 'gemini-4-neon-low', effort: 'high', timeoutSeconds: 60 });
  assert.ok(!agyEmbedded.includes('--effort'));
  assert.ok(agyEmbedded.includes('--print=Hello'));

  const agyBase = buildAgyArgs({ prompt: 'Hello', model: 'gemini-4-neon', effort: 'high', timeoutSeconds: 60 });
  assert.ok(agyBase.includes('--effort'));
  assert.ok(agyBase.includes('high'));
});

test('buildMinimalEnv isolates provider keys across CLIs', () => {
  const src = { PATH: '/usr/bin', HOME: '/u', OPENAI_API_KEY: 'sk-openai', ANTHROPIC_API_KEY: 'sk-anth', SECRET_TOKEN: 'nope' };
  const codexEnv = buildMinimalEnv('codex', src);
  assert.equal(codexEnv.OPENAI_API_KEY, 'sk-openai');
  assert.equal(codexEnv.ANTHROPIC_API_KEY, undefined);
  assert.equal(codexEnv.SECRET_TOKEN, undefined);
});

test('parsers handle Codex JSONL, Claude JSON, and agy thinkingTokens', () => {
  const c = parseCodexJsonl('{"type":"item.completed","item":{"type":"agent_message","text":"1, 2"}}\n{"type":"turn.completed","usage":{"input_tokens":100,"output_tokens":20,"cached_input_tokens":50}}');
  assert.equal(c.text, '1, 2');
  assert.equal(c.usage.cacheReadTokens, 50);

  const cl = parseClaudeJsonOutput(JSON.stringify({ result: '4, 5', is_error: false, duration_ms: 900, modelUsage: { 'claude-opus-5.5': { inputTokens: 80, outputTokens: 12 } } }));
  assert.equal(cl.responseModel, 'claude-opus-5.5');

  const agy = parseAgyJsonOutput('warning: ignored\n{"status":"SUCCESS","response":"OK\\n","duration_seconds":2.0,"usage":{"input_tokens":18000,"output_tokens":434,"thinking_tokens":432}}');
  assert.equal(agy.usage.thinkingTokens, 432);
  assert.equal(agy.durationMs, 2000);
});

test('URL validation, retry rules, pool retries, and multi-subscription catalog parsers', async () => {
  assert.equal(validateBaseUrl('https://api.openai.com/v1').ok, true);
  assert.equal(validateBaseUrl('http://example.com/v1').ok, true);
  assert.deepEqual(validateBaseUrl('http://192.168.1.10:8080/v1/'), { ok: true, url: 'http://192.168.1.10:8080/v1' });
  assert.deepEqual(validateBaseUrl('ftp://example.com/v1'), { ok: false, error: 'insecure_base_url' });
  assert.deepEqual(validateBaseUrl('http://user:pass@example.com/v1'), { ok: false, error: 'invalid_base_url' });
  assert.deepEqual(validateBaseUrl('http://example.com/v1?x=1'), { ok: false, error: 'invalid_base_url' });
  assert.deepEqual(validateBaseUrl('http://example.com/v1#frag'), { ok: false, error: 'invalid_base_url' });
  assert.equal(isRetryableError('http_401', 401), false);
  assert.equal(isRetryableError('http_503', 503), true);

  let calls = 0;
  const pool = await executeProbePool({
    challenges: [{ id: '1', expected_count: 10, prompt: 'go' }],
    maxAttempts: 2,
    validateSample: (text) => ({ accepted: text === 'good', count: text.length, error: 'insufficient_output' }),
    runOne: async () => ({ ok: true, text: ++calls === 1 ? 'bad' : 'good', durationMs: 10 }),
  });
  assert.equal(calls, 2);
  assert.equal(pool[0].state, 'complete');

  const toml = parseCodexConfigToml('model = "gpt-6.3-astra"\nmodel_reasoning_effort = \'medium\'\n');
  assert.equal(toml.model, 'gpt-6.3-astra');

  const agyList = parseAgyModelsText('Fetching...\ngemini-4-neon-low\tGemini Neon (Low)\ngemini-4-neon-high\tGemini Neon (High)\n');
  assert.equal(agyList.length, 1);
  assert.deepEqual(agyList[0].efforts, ['low', 'high']);

  const codexCatalog = normalizeCatalogModels('codex', [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra', isDefault: true, efforts: [{ value: 'low' }, { value: 'high' }, { value: 'ultra' }] },
    { id: 'group/group', label: 'Routing group', efforts: [{ value: 'low' }] },
  ]);
  assert.equal(codexCatalog[0].primary, true);
  assert.deepEqual(codexCatalog[0].efforts, ['low', 'high']);
  assert.deepEqual(codexCatalog[0].allEfforts, ['low', 'high', 'ultra']);
  assert.equal(codexCatalog[1].primary, false);

  const accts = parseOrcaAccountsJson({
    result: {
      codex: { accounts: [], activeAccountId: null, systemDefault: { hasAuth: true, email: 'user@example.com' } },
      antigravity: { accounts: [{ id: 'acc-1', email: 'g@example.com' }], activeAccountId: 'acc-1' },
      rateLimits: { codex: { status: 'ok', planType: 'prolite' }, antigravity: { status: 'ok' } },
    },
  });
  assert.equal(accts.byAgent.codex.signedIn, true);
  assert.equal(accts.byAgent.codex.accounts[0].id, 'system');
  assert.equal(accts.byAgent.agy.accounts[0].id, 'acc-1');
});

test('runTraceOneApiProbe sends requests to http:// relay endpoints', async () => {
  let calledUrl = '';
  let calledMethod = '';
  const res = await runTraceOneApiProbe({
    baseUrl: 'http://192.168.1.10:8080/v1/',
    apiKey: 'sk-local',
    model: 'gpt-6.2-astra',
    api: 'responses',
    prompt: 'Return 48 pairs',
    fetchFn: async (url, init) => {
      calledUrl = url;
      calledMethod = init.method;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'gpt-6.2-astra',
          output_text: '[[1,"apple"]]',
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
      };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(calledMethod, 'POST');
  assert.equal(calledUrl, 'http://192.168.1.10:8080/v1/responses');
  assert.equal(res.responseModel, 'gpt-6.2-astra');
  assert.equal(res.text, '[[1,"apple"]]');
});
