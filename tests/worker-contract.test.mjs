import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sanitizeHistoryRecord, startWorker } from '../src/worker.mjs';

function makeMockOrca(initialHistory = []) {
  const storage = new Map([['fp.history', initialHistory]]);
  const secrets = new Map();
  const handlers = new Map();
  const commands = new Map();
  const statusUpdates = [];
  const posts = [];
  const hostCalls = [];

  const orca = {
    log: () => {},
    storage: {
      get: async (k) => (storage.has(k) ? storage.get(k) : null),
      set: async (k, v) => { storage.set(k, v); },
      delete: async (k) => { storage.delete(k); },
    },
    secrets: {
      get: async (k) => (secrets.has(k) ? secrets.get(k) : null),
      set: async (k, v) => { secrets.set(k, v); },
      delete: async (k) => { secrets.delete(k); },
    },
    panels: {
      handle: (name, fn) => {
        handlers.set(name, fn);
        return { dispose: () => handlers.delete(name) };
      },
      post: (ev, payload) => { posts.push({ ev, payload }); },
    },
    commands: {
      register: (id, fn) => {
        commands.set(id, fn);
        return { dispose: () => commands.delete(id) };
      },
    },
    events: { on: () => ({ dispose: () => {} }) },
    host: {
      has: (m) => ['settings.get', 'workspace.readContext', 'workspace.list', 'agents.list', 'statusBar.update', 'terminal.sendText'].includes(m),
      call: async (m, params) => {
        hostCalls.push({ m, params });
        if (m === 'settings.get') return { settings: { language: 'en', passThresholdPct: 80 } };
        if (m === 'workspace.readContext') return { workspaceId: 'ws-1', branch: 'main', displayName: 'demo', terminals: [{ id: 'term-1', title: 'codex' }] };
        if (m === 'workspace.list') return { workspaces: [{ id: 'ws-1', name: 'demo', branch: 'main', path: '/tmp/demo' }] };
        if (m === 'agents.list') return { agents: [{ terminalId: 'term-1', agent: 'codex', state: 'waiting' }] };
        if (m === 'statusBar.update') { statusUpdates.push(params); return { ok: true }; }
        if (m === 'terminal.sendText') return { accepted: true };
        return null;
      },
    },
  };

  return { orca, storage, secrets, handlers, commands, statusUpdates, posts, hostCalls };
}

test('sanitizeHistoryRecord heals legacy v0.1 TraceOne probability:0 records and preserves thinkingTokens', () => {
  const healed = sanitizeHistoryRecord({
    id: 'old-1',
    at: 1000,
    channel: 'cli',
    engine: 'traceone',
    effort: 'high',
    verdict: {
      status: 'verified',
      expectedModel: 'gemini-4-neon',
      predictedModel: 'gemini-4-neon-low',
      predictedName: 'Gemini 4 Neon (Low)',
      probability: 0,
      support: 0.981,
      threshold: 0.2,
      topCandidates: [{ model: 'gemini-4-neon-low', displayName: 'Gemini 4 Neon (Low)', probability: 0, score: 2.5 }],
    },
    samples: [{ index: 0, state: 'complete', attempts: 1, parsedCount: 48, expectedCount: 48, usage: { inputTokens: 19000, outputTokens: 3000, thinkingTokens: 2800 } }],
  });
  assert.equal(healed.verdict.probability, null);
  assert.equal(healed.verdict.support, 0.981);
  assert.equal(healed.verdict.predictedName, 'Gemini 4 Neon');
  assert.equal(healed.verdict.topCandidates[0].probability, null);
  assert.equal(healed.verdict.topCandidates[0].displayName, 'Gemini 4 Neon');
  assert.equal(healed.samples[0].usage.thinkingTokens, 2800);
});

test('worker supports secret isolation, batch runs, auto routing (AGY Claude -> Dubias), account switch, and worst-severity status bar', async () => {
  const mock = makeMockOrca();
  let dubiasCalls = 0;
  let traceOneCalls = 0;
  let selectedAccount = null;

  const worker = await startWorker(mock.orca, {
    traceOneEngine: {
      getPrompt: () => 'Return 48 pairs',
      getRoutes: (p) => (p === 'antigravity' ? ['gemini-4-neon-low'] : ['gpt-6.2-astra', 'gpt-5.6-luna']),
      getStatus: () => ({ available: true, offline: true, totalRoutes: 17, codexRoutes: ['gpt-6.2-astra'], geminiRoutes: ['gemini-4-neon-low'] }),
      countPairsPreview: () => 48,
      analyze: async () => {
        traceOneCalls += 1;
        const pred = traceOneCalls === 1 ? 'gpt-6.2-astra' : 'gpt-5.6-luna';
        return {
          platform: 'codex',
          label: pred,
          closed: pred,
          path: 'legacy',
          valid: true,
          used: 48,
          support: 0.92,
          threshold: 0.5,
          candidates: [{ model: pred, displayName: pred, score: 1.5, relativeShare: 0.9 }],
          bankModelIds: ['gpt-6.2-astra', 'gpt-5.6-luna'],
        };
      },
    },
    contextDetector: {
      setDirs: () => {},
      selectAccount: async (agent, accountId) => {
        selectedAccount = { agent, accountId };
        return { ok: true };
      },
      discoverActiveTargets: async () => ({
        targets: [],
        subscriptions: [{ id: 'codex', name: 'Codex', signedIn: true, cliAvailable: true, accounts: [], models: [] }],
        defaultTarget: { id: 'default:codex', agent: 'codex', requestedModel: 'gpt-6.2-astra', effort: 'low', passive: {} },
        defaults: { codex: { model: 'gpt-6.2-astra', effort: 'low', account: '' }, claude: {}, agy: {} },
        modelCatalogs: { codex: [], agy: [], claude: [] },
      }),
    },
    dubiasEngine: {
      getStatus: async () => ({ available: true, loaded: true, updating: false, builtAt: '2026-12-20', modelCount: 78, modelIds: ['claude-opus-5.5'], sizeBytes: 100 }),
      generateChallenges: () => [{ id: 'd1', expected_count: 300, prompt: 'Pick 300 ints' }],
      parseNumbers: () => Array(200).fill(12),
      ensureLoaded: async () => {},
      analyze: async () => {
        dubiasCalls += 1;
        return {
          analysis: { decision: 'scored', prediction: 'claude-opus-5.5', probability: 0.91, used_outputs: 3, results: [{ model: 'claude-opus-5.5', display_name: 'Claude Opus 5.5', probability: 0.91, score: 1.0 }] },
          bankModelIds: ['claude-opus-5.5'],
          builtAt: '2026-12-20',
        };
      },
    },
    detectClisFn: () => ({ codex: true, claude: true, agy: true }),
    runCliProbeFn: async () => ({ ok: true, text: '[]', durationMs: 25, usage: { inputTokens: 100, outputTokens: 20, thinkingTokens: 15 } }),
  });

  // Secret isolation check
  const saved = await worker.saveApiProfile({ name: 'Local Relay', baseUrl: 'http://192.168.1.10:8080/v1', api: 'responses', model: 'gpt-6.2-astra', apiKey: 'sk-secret-xyz' });
  assert.equal(saved.ok, true);
  assert.equal(saved.apiProfile.name, 'Local Relay');
  assert.equal(saved.apiProfile.baseUrl, 'http://192.168.1.10:8080/v1');
  assert.equal(saved.hasApiKey, true);
  assert.ok(!JSON.stringify(mock.storage.get('fp.apiProfile')).includes('sk-secret-xyz'));

  // Account switch
  const acctRes = await worker.selectAccount({ agent: 'codex', accountId: 'acc-9' });
  assert.equal(acctRes.ok, true);
  assert.deepEqual(selectedAccount, { agent: 'codex', accountId: 'acc-9' });

  // Non-blocking batch with 2 Codex items (verified + downgraded) + 1 AGY Claude item (auto -> dubias!)
  const started = await worker.runBatch({
    mode: 'all-efforts',
    label: 'Mixed Batch',
    items: [
      { channel: 'cli', agent: 'codex', model: 'gpt-6.2-astra', effort: 'low', engine: 'auto' },
      { channel: 'cli', agent: 'codex', model: 'gpt-6.2-astra', effort: 'high', engine: 'auto' },
      { channel: 'cli', agent: 'agy', model: 'claude-opus-5-5', effort: 'low', engine: 'auto' },
    ],
  });
  assert.equal(started.ok, true);
  assert.equal(started.started, true);
  assert.equal(started.total, 3);
  await worker.waitForIdle();

  assert.equal(traceOneCalls, 2);
  assert.equal(dubiasCalls, 1);
  // Per-item startedAt and incremental history updates must be emitted while batch is still probing.
  const activeProgressEvents = mock.posts.filter((p) => p.ev === 'fp.progress' && p.payload?.phase === 'probing' && p.payload?.batch);
  assert.ok(activeProgressEvents.some((p) => p.payload.batch.items.some((it) => it.status === 'running' && typeof it.startedAt === 'number' && it.startedAt > 0)));
  assert.ok(activeProgressEvents.some((p) => Array.isArray(p.payload.history) && p.payload.history.length >= 1 && p.payload.batch.items.some((it) => it.status === 'done' && typeof it.startedAt === 'number' && it.startedAt > 0)));
  // Worst severity across batch (downgraded) wins status bar tone.
  assert.equal(mock.statusUpdates.at(-1).tone, 'danger');

  const snap = await worker.buildSnapshot();
  assert.equal(snap.history.length, 3);
  assert.equal(snap.batch.completed, 3);
  assert.equal(snap.batch.running, false);

  // Push prompt never submits
  await worker.pushPrompt({ prompt: 'hello' });
  assert.equal(mock.hostCalls.find((c) => c.m === 'terminal.sendText').params.enter, false);

  await worker.stop();
});

test('worker.openTab opens workspace fallback .orca/model-fingerprint.modelfp and fails gracefully without workspace', async () => {
  const wsDir = await mkdtemp(join(tmpdir(), 'fp-opentab-'));
  try {
    const opened = [];
    const mock = makeMockOrca();
    mock.orca.host.has = (m) => ['settings.get', 'workspace.readContext', 'workspace.list', 'editor.open'].includes(m);
    mock.orca.host.call = async (m, params) => {
      if (m === 'settings.get') return { settings: { language: 'en' } };
      if (m === 'workspace.readContext') return { workspaceId: 'ws-1', branch: 'main', displayName: 'demo', terminals: [] };
      if (m === 'workspace.list') return { workspaces: [{ id: 'ws-1', name: 'demo', branch: 'main', path: wsDir }] };
      if (m === 'editor.open') {
        opened.push(params);
        if (String(params.path).startsWith('/')) throw new Error('outside_workspace');
        return { opened: true };
      }
      return null;
    };

    const worker = await startWorker(mock.orca);
    const res = await worker.openTab();
    assert.equal(res.ok, true);
    assert.equal(res.path, '.orca/model-fingerprint.modelfp');
    assert.equal(opened.at(-1).workspaceId, 'ws-1');
    const stubText = await readFile(join(wsDir, '.orca', 'model-fingerprint.modelfp'), 'utf8');
    assert.equal(JSON.parse(stubText).kind, 'orc-model-fingerprint');
    await worker.stop();

    const emptyMock = makeMockOrca();
    emptyMock.orca.host.has = (m) => ['workspace.readContext', 'workspace.list', 'editor.open'].includes(m);
    emptyMock.orca.host.call = async (m) => {
      if (m === 'workspace.readContext') return null;
      if (m === 'workspace.list') return { workspaces: [] };
      return null;
    };
    const emptyWorker = await startWorker(emptyMock.orca);
    const failRes = await emptyWorker.openTab();
    assert.equal(failRes.ok, false);
    assert.equal(failRes.error, 'open_tab_unavailable');
    await emptyWorker.stop();
  } finally {
    await rm(wsDir, { recursive: true, force: true });
  }
});

test('worker supports http:// custom API checks with optional profile name labels', async () => {
  const mock = makeMockOrca();
  const seenTraceOneBaseUrls = [];
  const seenDubiasBaseUrls = [];

  const worker = await startWorker(mock.orca, {
    traceOneEngine: {
      getPrompt: () => 'Return 48 pairs',
      getRoutes: () => ['gpt-6.2-astra'],
      getStatus: () => ({ available: true, offline: true, totalRoutes: 17, codexRoutes: ['gpt-6.2-astra'], geminiRoutes: [] }),
      countPairsPreview: () => 48,
      analyze: async () => ({
        platform: 'codex',
        label: 'gpt-6.2-astra',
        closed: 'gpt-6.2-astra',
        path: 'legacy',
        valid: true,
        used: 48,
        support: 0.94,
        threshold: 0.5,
        candidates: [{ model: 'gpt-6.2-astra', displayName: 'GPT-6.2 Astra', score: 1.5, relativeShare: 0.94 }],
        bankModelIds: ['gpt-6.2-astra'],
      }),
    },
    dubiasEngine: {
      getStatus: async () => ({ available: true, loaded: true, updating: false, builtAt: '2026-12-20', modelCount: 78, modelIds: ['claude-opus-5.5'], sizeBytes: 100 }),
      ensureLoaded: async () => {},
      detectApi: async (cfg) => {
        seenDubiasBaseUrls.push(cfg.baseUrl);
        return {
          analysis: { decision: 'scored', prediction: 'claude-opus-5.5', probability: 0.92, used_outputs: 3, results: [{ model: 'claude-opus-5.5', display_name: 'Claude Opus 5.5', probability: 0.92, score: 1.0 }] },
          bankModelIds: ['claude-opus-5.5'],
          builtAt: '2026-12-20',
          samples: [],
        };
      },
    },
    runTraceOneApiFn: async (cfg) => {
      seenTraceOneBaseUrls.push(cfg.baseUrl);
      return { ok: true, text: '[]', durationMs: 20, responseModel: 'gpt-6.2-astra', usage: { inputTokens: 10, outputTokens: 5 } };
    },
  });

  const saved = await worker.saveApiProfile({
    name: 'Local Relay',
    baseUrl: 'http://192.168.1.10:8080/v1/',
    api: 'responses',
    model: 'gpt-6.2-astra',
    apiKey: 'sk-relay',
  });
  assert.equal(saved.ok, true);

  await worker.runBatch({
    mode: 'single',
    label: 'Local Relay · gpt-6.2-astra',
    items: [
      { channel: 'api', name: 'Local Relay', baseUrl: 'http://192.168.1.10:8080/v1/', api: 'responses', model: 'gpt-6.2-astra', engine: 'traceone' },
      { channel: 'api', name: '', baseUrl: 'http://192.168.1.10:8080/v1/', api: 'messages', model: 'claude-opus-5.5', engine: 'dubias' },
    ],
  });
  await worker.waitForIdle();

  assert.deepEqual(seenTraceOneBaseUrls, ['http://192.168.1.10:8080/v1']);
  assert.deepEqual(seenDubiasBaseUrls, ['http://192.168.1.10:8080/v1']);

  const snap = await worker.buildSnapshot();
  const traceOneRec = snap.history.find((r) => r.engine === 'traceone');
  const dubiasRec = snap.history.find((r) => r.engine === 'dubias');
  assert.equal(traceOneRec?.account, 'Local Relay (192.168.1.10:8080)');
  assert.equal(dubiasRec?.account, '192.168.1.10:8080');

  await worker.stop();
});
