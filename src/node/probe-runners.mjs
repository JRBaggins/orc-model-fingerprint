// Sandboxed CLI (Codex, Claude Code, Antigravity) and Custom API Relay probe runners.
// Enforces minimal per-CLI env isolation, zero credential file reads, process-group kill on abort/timeout,
// strict loopback-or-HTTPS URL checks, and retry rules aligned with CodexProxy RS.
import { spawn } from 'node:child_process';
import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import {
  extractEffortFromModelId,
  isPlaceholderModel,
  isValidCliModelId,
} from '../core/model-catalog.mjs';

const MAX_OUTPUT_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 150_000;
const VALID_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

const COMMON_ENV_KEYS = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'SHELL',
  'XDG_CONFIG_HOME',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
];

const CLI_ENV_KEYS = {
  codex: ['CODEX_HOME', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_ORG_ID', 'OPENAI_PROJECT'],
  claude: [
    'CLAUDE_CONFIG_DIR',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_BASE_URL',
    'ANTHROPIC_MODEL',
  ],
  agy: ['GOOGLE_API_KEY', 'GEMINI_API_KEY'],
};

function isExecutableFile(filePath) {
  try {
    if (!statSync(filePath).isFile()) return false;
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function compareSemverDesc(a, b) {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function listNvmCandidates(home, binName) {
  if (!home) return [];
  try {
    return readdirSync(join(home, '.nvm', 'versions', 'node'))
      .sort(compareSemverDesc)
      .map((ver) => join(home, '.nvm', 'versions', 'node', ver, 'bin', binName));
  } catch {
    return [];
  }
}

export function resolveCliBinary(cli, { env = process.env, home = homedir() } = {}) {
  if (cli !== 'codex' && cli !== 'claude' && cli !== 'agy') return null;
  const binName = process.platform === 'win32' ? `${cli}.exe` : cli;
  const pathVal = typeof env?.PATH === 'string' ? env.PATH : '';
  for (const dir of pathVal.split(delimiter)) {
    const clean = dir.trim();
    if (!clean || !isAbsolute(clean)) continue;
    const candidate = join(clean, binName);
    if (isExecutableFile(candidate)) return candidate;
  }
  if (!home) return null;
  const candidates =
    cli === 'claude'
      ? [
          join(home, '.local', 'bin', 'claude'),
          join(home, '.claude', 'local', 'claude'),
          join(home, '.bun', 'bin', 'claude'),
          ...listNvmCandidates(home, 'claude'),
          '/opt/homebrew/bin/claude',
          '/usr/local/bin/claude',
        ]
      : cli === 'agy'
        ? [
            join(home, '.local', 'bin', 'agy'),
            '/opt/homebrew/bin/agy',
            '/usr/local/bin/agy',
            ...listNvmCandidates(home, 'agy'),
          ]
        : [
            '/opt/homebrew/bin/codex',
            '/usr/local/bin/codex',
            join(home, '.local', 'bin', 'codex'),
            join(home, '.volta', 'bin', 'codex'),
            join(home, '.bun', 'bin', 'codex'),
            ...listNvmCandidates(home, 'codex'),
          ];
  return candidates.find(isExecutableFile) || null;
}

export function detectAvailableClis({ env = process.env, home = homedir() } = {}) {
  return {
    codex: Boolean(resolveCliBinary('codex', { env, home })),
    claude: Boolean(resolveCliBinary('claude', { env, home })),
    agy: Boolean(resolveCliBinary('agy', { env, home })),
  };
}

export function buildMinimalEnv(cli, sourceEnv = process.env, { binDir = '' } = {}) {
  const env = { NO_COLOR: '1' };
  const keys = [...COMMON_ENV_KEYS, ...(CLI_ENV_KEYS[cli] || [])];
  for (const key of keys) {
    if (typeof sourceEnv[key] === 'string' && sourceEnv[key].length > 0) {
      env[key] = sourceEnv[key];
    }
  }
  if (binDir) {
    const curPath = env.PATH || '/usr/bin:/bin';
    const parts = curPath.split(delimiter).filter(Boolean);
    if (!parts.includes(binDir)) env.PATH = [binDir, ...parts].join(delimiter);
  }
  return env;
}

export function buildCodexArgs({ model = '', effort = '', workDir = '', outFile = '' } = {}) {
  const args = [
    'exec',
    '--ignore-user-config',
    '--ignore-rules',
    '--sandbox',
    'read-only',
    '--skip-git-repo-check',
    '--ephemeral',
    '--no-subagents',
    '--disable',
    'hooks',
    '--disable',
    'apps',
    '--disable',
    'browser_use',
    '--disable',
    'computer_use',
    '--disable',
    'multi_agent_v2',
    '--color',
    'never',
    '--json',
    '-c',
    'mcp_servers={}',
    '-c',
    'tools.web_search=false',
  ];
  if (isValidCliModelId('codex', model)) {
    args.push('--model', String(model).trim());
  }
  const cleanEffort = String(effort || '').trim().toLowerCase();
  if (VALID_EFFORTS.has(cleanEffort)) {
    args.push('-c', `model_reasoning_effort=${JSON.stringify(cleanEffort)}`);
  }
  if (workDir) args.push('-C', workDir);
  if (outFile) args.push('-o', outFile);
  args.push('-');
  return args;
}

export function buildClaudeArgs({ model = '', effort = '' } = {}) {
  const args = [
    '-p',
    '--permission-mode',
    'plan',
    '--tools',
    '',
    '--strict-mcp-config',
    '--mcp-config',
    '{"mcpServers":{}}',
    '--setting-sources',
    'user',
    '--settings',
    '{"disableAllHooks":true}',
    '--disable-slash-commands',
    '--no-session-persistence',
    '--output-format',
    'json',
    '--system-prompt',
    'You are a helpful assistant.',
  ];
  // Never pass localized non-ASCII placeholder labels or non-Claude IDs to --model.
  if (isValidCliModelId('claude', model) && !isPlaceholderModel(model)) {
    args.push('--model', String(model).trim());
  }
  const cleanEffort = String(effort || '').trim().toLowerCase();
  if (['low', 'medium', 'high', 'xhigh', 'max'].includes(cleanEffort)) {
    args.push('--effort', cleanEffort);
  }
  return args;
}

export function buildAgyArgs({ prompt = '', model = '', effort = '', timeoutSeconds = 150 } = {}) {
  const safeTimeout = Math.max(10, Math.min(300, Math.ceil(Number(timeoutSeconds) || 150)));
  const args = [
    '--no-server',
    '--sandbox',
    '--disable-slash-commands',
    '--output-format',
    'json',
    '--print-timeout',
    `${safeTimeout}s`,
  ];
  const cleanModel = String(model || '').trim();
  if (isValidCliModelId('agy', cleanModel)) {
    args.push('--model', cleanModel);
  }
  // Do NOT pass conflicting --effort when the selected agy model ID already encodes an effort suffix.
  const embeddedEffort = extractEffortFromModelId(cleanModel);
  const cleanEffort = String(effort || '').trim().toLowerCase();
  if (!embeddedEffort && VALID_EFFORTS.has(cleanEffort)) {
    args.push('--effort', cleanEffort);
  }
  // Confirmed locally: `agy` requires `--print=<prompt>` attached directly to the flag.
  args.push(`--print=${String(prompt ?? '')}`);
  return args;
}

export function parseCodexJsonl(stdout = '') {
  let finalText = '';
  let usage = null;
  let responseModel = null;
  let error = null;
  for (const line of String(stdout).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let ev;
    try {
      ev = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (ev?.type === 'item.completed' && ev.item?.type === 'agent_message' && typeof ev.item.text === 'string') {
      finalText = ev.item.text;
    } else if (ev?.type === 'turn.completed' && ev.usage && typeof ev.usage === 'object') {
      usage = {
        inputTokens: Number(ev.usage.input_tokens) || 0,
        outputTokens: Number(ev.usage.output_tokens) || 0,
        cacheReadTokens: Number(ev.usage.cached_input_tokens ?? ev.usage.cache_read_input_tokens) || 0,
      };
    } else if (ev?.type === 'turn.failed') {
      error = String(ev.error?.message || 'Codex turn failed');
    } else if (ev?.type === 'error' && ev.message) {
      error = String(ev.message);
    }
    if (typeof ev?.model === 'string' && ev.model) responseModel = ev.model;
  }
  return { text: finalText, usage, responseModel, error };
}

export function parseClaudeJsonOutput(stdout = '') {
  const raw = String(stdout ?? '').trim();
  if (!raw) return { text: '', usage: null, responseModel: null, error: 'empty_output' };
  const lines = raw.split(/\r?\n/).reverse();
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('{') || !t.endsWith('}')) continue;
    try {
      const obj = JSON.parse(t);
      const modelKeys = obj.modelUsage && typeof obj.modelUsage === 'object' ? Object.keys(obj.modelUsage) : [];
      const firstModel = modelKeys[0] || null;
      const usageObj = (firstModel && obj.modelUsage[firstModel]) || obj.usage || null;
      const usage = usageObj
        ? {
            inputTokens: Number(usageObj.inputTokens ?? usageObj.input_tokens) || 0,
            outputTokens: Number(usageObj.outputTokens ?? usageObj.output_tokens) || 0,
            cacheReadTokens: Number(usageObj.cacheReadInputTokens ?? usageObj.cache_read_input_tokens) || 0,
          }
        : null;
      if (obj.is_error === true) {
        return { text: '', usage, responseModel: firstModel, error: String(obj.result || obj.error || 'claude_error') };
      }
      return {
        text: typeof obj.result === 'string' ? obj.result : '',
        usage,
        responseModel: firstModel,
        durationMs: Number.isFinite(Number(obj.duration_ms)) ? Number(obj.duration_ms) : null,
        error: null,
      };
    } catch {
      continue;
    }
  }
  return { text: raw, usage: null, responseModel: null, error: null };
}

export function parseAgyJsonOutput(stdout = '') {
  const raw = String(stdout ?? '').trim();
  if (!raw) return { text: '', usage: null, responseModel: null, error: 'empty_output' };
  const lines = raw.split(/\r?\n/).reverse();
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('{') || !t.endsWith('}')) continue;
    try {
      const obj = JSON.parse(t);
      const okStatus = !obj.status || String(obj.status).toUpperCase() === 'SUCCESS';
      const usage = obj.usage && typeof obj.usage === 'object'
        ? {
            inputTokens: Number(obj.usage.input_tokens) || 0,
            outputTokens: Number(obj.usage.output_tokens) || 0,
            cacheReadTokens: Number(obj.usage.cache_read_tokens) || 0,
            thinkingTokens: Number(obj.usage.thinking_tokens) || 0,
          }
        : null;
      if (!okStatus) {
        return {
          text: '',
          usage,
          responseModel: null,
          durationMs: Number.isFinite(Number(obj.duration_seconds)) ? Number(obj.duration_seconds) * 1000 : null,
          error: String(obj.error || obj.response || `status_${obj.status}`),
        };
      }
      return {
        text: typeof obj.response === 'string' ? obj.response : '',
        usage,
        responseModel: null,
        durationMs: Number.isFinite(Number(obj.duration_seconds)) ? Number(obj.duration_seconds) * 1000 : null,
        error: null,
      };
    } catch {
      continue;
    }
  }
  return { text: raw, usage: null, responseModel: null, error: null };
}

export function validateBaseUrl(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl ?? '').trim());
  } catch {
    return { ok: false, error: 'invalid_base_url' };
  }
  const host = url.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback))) {
    return { ok: false, error: 'insecure_base_url' };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false, error: 'invalid_base_url' };
  }
  return { ok: true, url: url.href.replace(/\/+$/, '') };
}

export function isRetryableError(errMsg = '', httpStatus = null) {
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) return false;
  const s = String(errMsg || '').toLowerCase();
  if (/aborted|cancelled|canceled|401|403|429|unauthorized|forbidden|quota|invalid_api_key|cli_not_found/.test(s)) {
    return false;
  }
  if (httpStatus !== null && (httpStatus === 408 || httpStatus >= 500)) return true;
  if (/timeout|econnreset|etimedout|502|503|504|insufficient|format|empty_output|temporary/.test(s)) return true;
  return false;
}

function killGroup(child) {
  try {
    if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // already exited
    }
  }
}

async function readFileBounded(filePath, maxBytes = MAX_OUTPUT_BYTES) {
  let handle = null;
  try {
    handle = await open(filePath, 'r');
    const st = await handle.stat();
    if (!st.isFile() || st.size > maxBytes) return '';
    const buf = Buffer.allocUnsafe(st.size);
    const { bytesRead } = await handle.read(buf, 0, st.size, 0);
    return buf.subarray(0, bytesRead).toString('utf8').trim();
  } catch {
    return '';
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

function runSubprocess(cmd, args, { stdinText = null, cwd, timeoutMs, env, signal }) {
  return new Promise((resolve) => {
    const startMs = Date.now();
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let overflow = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const outChunks = [];
    const errChunks = [];
    let timer = null;
    let killTimer = null;
    let child = null;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ ...res, durationMs: Date.now() - startMs });
    };

    const onAbort = () => {
      aborted = true;
      if (child) killGroup(child);
      killTimer = setTimeout(() => finish({ ok: false, error: 'aborted', stdout: '', stderr: '' }), 1500);
      killTimer.unref?.();
    };

    if (signal?.aborted) {
      finish({ ok: false, error: 'aborted', stdout: '', stderr: '' });
      return;
    }

    try {
      child = spawn(cmd, args, {
        cwd,
        env,
        stdio: [stdinText !== null ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      });
    } catch (err) {
      finish({ ok: false, error: err?.code === 'ENOENT' ? 'cli_not_found' : String(err?.code || 'spawn_error'), stdout: '', stderr: '' });
      return;
    }

    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      timedOut = true;
      killGroup(child);
      killTimer = setTimeout(() => finish({ ok: false, error: 'timeout', stdout: '', stderr: '' }), 1500);
      killTimer.unref?.();
    }, timeoutMs);

    child.stdin?.on('error', () => {});
    child.stdout?.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_OUTPUT_BYTES * 2) {
        overflow = true;
        killGroup(child);
        return;
      }
      outChunks.push(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes <= 64 * 1024) errChunks.push(chunk);
    });
    child.on('error', (err) => {
      finish({ ok: false, error: err?.code === 'ENOENT' ? 'cli_not_found' : String(err?.code || 'spawn_error'), stdout: '', stderr: '' });
    });
    child.on('close', (code) => {
      if (aborted) return finish({ ok: false, error: 'aborted', stdout: '', stderr: '' });
      if (timedOut) return finish({ ok: false, error: 'timeout', stdout: '', stderr: '' });
      if (overflow) return finish({ ok: false, error: 'output_too_large', stdout: '', stderr: '' });
      const stdout = Buffer.concat(outChunks).toString('utf8');
      const stderr = Buffer.concat(errChunks).toString('utf8').trim();
      if (code === 0) finish({ ok: true, stdout, stderr });
      else finish({ ok: false, error: stderr.slice(0, 240) || `exit_${code}`, stdout, stderr });
    });

    if (stdinText !== null) {
      try {
        child.stdin.end(stdinText, 'utf8');
      } catch {
        finish({ ok: false, error: 'stdin_error', stdout: '', stderr: '' });
      }
    }
  });
}

export async function runCliProbe({
  cli,
  prompt,
  model = '',
  effort = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal,
  env = process.env,
  home = homedir(),
  binOverride = null,
} = {}) {
  if (signal?.aborted) return { ok: false, error: 'aborted', text: '', durationMs: 0 };
  const bin = binOverride || resolveCliBinary(cli, { env, home });
  if (!bin) return { ok: false, error: 'cli_not_found', text: '', durationMs: 0 };

  const childEnv = buildMinimalEnv(cli, env, { binDir: isAbsolute(bin) ? dirname(bin) : '' });
  const tmpBase = typeof env?.TMPDIR === 'string' && isAbsolute(env.TMPDIR) ? env.TMPDIR : tmpdir();
  const workDir = await mkdtemp(join(tmpBase, 'orca-fp-'));
  try {
    if (cli === 'codex') {
      const outFile = join(workDir, 'last-message.txt');
      const args = buildCodexArgs({ model, effort, workDir, outFile });
      const res = await runSubprocess(bin, args, { stdinText: prompt, cwd: workDir, timeoutMs, env: childEnv, signal });
      const parsed = parseCodexJsonl(res.stdout);
      const fileText = !parsed.text ? await readFileBounded(outFile) : '';
      const text = (parsed.text || fileText).trim();
      if (!res.ok && !text) return { ok: false, error: parsed.error || res.error, text: '', usage: parsed.usage, responseModel: parsed.responseModel, durationMs: res.durationMs };
      if (!text) return { ok: false, error: parsed.error || 'empty_output', text: '', usage: parsed.usage, responseModel: parsed.responseModel, durationMs: res.durationMs };
      return { ok: true, text, usage: parsed.usage, responseModel: parsed.responseModel, durationMs: res.durationMs, error: null };
    }

    if (cli === 'claude') {
      const args = buildClaudeArgs({ model, effort });
      const res = await runSubprocess(bin, args, { stdinText: prompt, cwd: workDir, timeoutMs, env: childEnv, signal });
      const parsed = parseClaudeJsonOutput(res.stdout);
      if (!res.ok) return { ok: false, error: parsed.error || res.error, text: '', usage: parsed.usage, responseModel: parsed.responseModel, durationMs: res.durationMs };
      if (parsed.error || !parsed.text.trim()) {
        return { ok: false, error: parsed.error || 'empty_output', text: '', usage: parsed.usage, responseModel: parsed.responseModel, durationMs: parsed.durationMs ?? res.durationMs };
      }
      return { ok: true, text: parsed.text.trim(), usage: parsed.usage, responseModel: parsed.responseModel, durationMs: parsed.durationMs ?? res.durationMs, error: null };
    }

    if (cli === 'agy') {
      const args = buildAgyArgs({ prompt, model, effort, timeoutSeconds: timeoutMs / 1000 });
      const res = await runSubprocess(bin, args, { stdinText: null, cwd: workDir, timeoutMs, env: childEnv, signal });
      const parsed = parseAgyJsonOutput(res.stdout);
      if (!res.ok) return { ok: false, error: parsed.error || res.error, text: '', usage: parsed.usage, responseModel: null, durationMs: res.durationMs };
      if (parsed.error || !parsed.text.trim()) {
        return { ok: false, error: parsed.error || 'empty_output', text: '', usage: parsed.usage, responseModel: null, durationMs: parsed.durationMs ?? res.durationMs };
      }
      return { ok: true, text: parsed.text.trim(), usage: parsed.usage, responseModel: null, durationMs: parsed.durationMs ?? res.durationMs, error: null };
    }

    return { ok: false, error: 'unsupported_cli', text: '', durationMs: 0 };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runTraceOneApiProbe({
  baseUrl,
  apiKey = '',
  model,
  api = 'responses',
  effort = '',
  prompt,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal,
  fetchFn = fetch,
} = {}) {
  const checked = validateBaseUrl(baseUrl);
  if (!checked.ok) return { ok: false, error: checked.error, text: '', durationMs: 0 };
  if (!String(model || '').trim()) return { ok: false, error: 'missing_model', text: '', durationMs: 0 };

  const startMs = Date.now();
  const base = checked.url;
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  let endpoint = '';
  let body = {};

  if (api === 'messages') {
    endpoint = base.endsWith('/messages') ? base : /\/v\d+$/i.test(base) ? `${base}/messages` : `${base}/v1/messages`;
    if (apiKey) headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    body = { model, max_tokens: 2048, messages: [{ role: 'user', content: prompt }] };
    if (VALID_EFFORTS.has(effort)) body.output_config = { effort };
  } else if (api === 'chat_completions') {
    endpoint = base.endsWith('/chat/completions') ? base : /\/v\d+$/i.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    body = { model, messages: [{ role: 'user', content: prompt }] };
    if (VALID_EFFORTS.has(effort)) body.reasoning_effort = effort;
  } else {
    endpoint = base.endsWith('/responses') ? base : /\/v\d+$/i.test(base) ? `${base}/responses` : `${base}/v1/responses`;
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    body = { model, input: prompt };
    if (VALID_EFFORTS.has(effort)) body.reasoning = { effort };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('timeout'), timeoutMs);
  const onExtAbort = () => controller.abort('aborted');
  signal?.addEventListener('abort', onExtAbort, { once: true });

  try {
    const resp = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: 'error',
    });
    const status = resp.status;
    if (!resp.ok) {
      return { ok: false, httpStatus: status, error: `http_${status}`, text: '', durationMs: Date.now() - startMs };
    }
    const json = await resp.json();
    let text = '';
    if (api === 'messages') {
      text = Array.isArray(json.content)
        ? json.content.filter((b) => b?.type === 'text').map((b) => b.text).join('')
        : '';
    } else if (api === 'chat_completions') {
      text = String(json.choices?.[0]?.message?.content ?? '');
    } else {
      text = typeof json.output_text === 'string'
        ? json.output_text
        : Array.isArray(json.output)
          ? json.output
              .flatMap((it) => (Array.isArray(it?.content) ? it.content : []))
              .filter((b) => b?.type === 'output_text' || b?.type === 'text')
              .map((b) => b.text || '')
              .join('')
          : '';
    }
    const u = json.usage || {};
    const usage = {
      inputTokens: Number(u.input_tokens ?? u.prompt_tokens) || 0,
      outputTokens: Number(u.output_tokens ?? u.completion_tokens) || 0,
      cacheReadTokens: Number(u.cache_read_input_tokens ?? u.input_tokens_details?.cached_tokens) || 0,
    };
    return {
      ok: Boolean(text.trim()),
      error: text.trim() ? null : 'empty_output',
      text: text.trim(),
      responseModel: typeof json.model === 'string' ? json.model : null,
      usage,
      durationMs: Date.now() - startMs,
    };
  } catch (err) {
    const reason = signal?.aborted ? 'aborted' : controller.signal.aborted ? 'timeout' : String(err?.message || 'network_error');
    return { ok: false, error: reason, text: '', durationMs: Date.now() - startMs };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExtAbort);
  }
}

async function sleepAbortable(ms, signal) {
  if (ms <= 0) return;
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      clearTimeout(t);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }
  });
}

/**
 * Runs a bounded concurrent pool of challenges with retry/backoff semantics matching CPRS.
 */
export async function executeProbePool({
  challenges,
  concurrency = 1,
  maxAttempts = 3,
  validateSample,
  runOne,
  signal,
  onProgress,
} = {}) {
  const safeConcurrency = Math.max(1, Math.min(3, Number(concurrency) || 1, challenges.length || 1));
  const samples = challenges.map((ch, idx) => ({
    index: idx,
    expectedCount: ch.expected_count ?? 48,
    state: 'queued',
    attempts: 0,
    parsedCount: 0,
    durationMs: null,
    usage: null,
    responseModel: null,
    text: '',
    error: null,
  }));

  const emit = () => onProgress?.(samples.map((s) => ({ ...s })));
  emit();

  let cursor = 0;
  async function worker() {
    while (cursor < challenges.length) {
      if (signal?.aborted) return;
      const idx = cursor++;
      const ch = challenges[idx];
      const s = samples[idx];

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (signal?.aborted) {
          s.state = 'cancelled';
          s.error = 'aborted';
          emit();
          return;
        }
        s.state = 'running';
        s.attempts = attempt;
        s.error = null;
        emit();

        const res = await runOne(ch, idx, attempt);
        s.durationMs = res.durationMs ?? s.durationMs;
        if (res.usage) s.usage = res.usage;
        if (res.responseModel) s.responseModel = res.responseModel;

        if (signal?.aborted || res.error === 'aborted') {
          s.state = 'cancelled';
          s.error = 'aborted';
          emit();
          return;
        }

        if (res.ok && res.text) {
          const check = validateSample ? validateSample(res.text, ch) : { accepted: true, count: res.text.length, error: null };
          s.parsedCount = check.count ?? 0;
          s.text = res.text;
          if (check.accepted) {
            s.state = 'complete';
            s.error = null;
            emit();
            break;
          }
          s.error = check.error || 'insufficient_output';
          if (attempt < maxAttempts) {
            await sleepAbortable(1000 * (1 << attempt), signal);
            continue;
          }
          s.state = 'failed';
          emit();
          break;
        }

        s.error = res.error || 'probe_failed';
        if (attempt < maxAttempts && isRetryableError(s.error, res.httpStatus ?? null)) {
          await sleepAbortable(1000 * (1 << attempt), signal);
          continue;
        }
        s.state = 'failed';
        emit();
        break;
      }
    }
  }

  await Promise.all(Array.from({ length: safeConcurrency }, () => worker()));
  return samples;
}
