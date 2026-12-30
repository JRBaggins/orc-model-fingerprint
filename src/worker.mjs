// Orca trusted-worker entry point for orc-model-fingerprint v0.2.0.
// Manual trigger only: never sends background/scheduled probes or downloads banks on activation.
import { randomUUID } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatCanonicalModelLabel,
  formatModelLabel,
  inferTraceOnePlatform,
  isClaudeAlias,
  isModelCovered,
  isPlaceholderModel,
} from './core/model-catalog.mjs';
import { formatTerminalPayload } from './core/terminal-paste.mjs';
import {
  evaluateDubiasVerdict,
  evaluateTraceOneVerdict,
  finiteOrNull,
  formatDiagnosticSummary,
} from './core/verdict.mjs';
import { createDubiasEngine } from './node/dubias-engine.mjs';
import { createOrcaContextDetector } from './node/orca-context.mjs';
import {
  detectAvailableClis,
  executeProbePool,
  runCliProbe,
  runTraceOneApiProbe,
  validateBaseUrl,
} from './node/probe-runners.mjs';
import { createTraceOneEngine } from './node/traceone-engine.mjs';

const ANSWER_MAX_BYTES = 880 * 1024;
const ANSWER_MAX_OBJECTS = 9_000;
const HISTORY_MAX_ITEMS = 40;
const HISTORY_MAX_BYTES = 180 * 1024;
const BATCH_MAX_ITEMS = 25;
const SETTINGS_TTL_MS = 6_000;
const WORKSPACES_TTL_MS = 8_000;

const STORAGE_KEYS = {
  history: 'fp.history',
  apiProfile: 'fp.apiProfile',
};
const SECRET_KEYS = {
  apiKey: 'fp.customApiKey',
};

const STATUS_BAR_LABELS = {
  verified: { text: 'FP: Verified', tone: 'success' },
  downgraded: { text: 'FP: Downgraded', tone: 'danger' },
  mismatched: { text: 'FP: Mismatch', tone: 'danger' },
  mixed: { text: 'FP: Mixed', tone: 'warning' },
  inconclusive: { text: 'FP: Unclear', tone: 'neutral' },
};

const SEVERITY_RANK = {
  downgraded: 4,
  mismatched: 4,
  mixed: 3,
  verified: 2,
  inconclusive: 1,
};

const KNOWN_AGENT_TUIS = new Set(['claude', 'codex', 'agy', 'antigravity', 'gemini', 'opencode', 'pi', 'omp']);
const BUNDLED_TEMPLATE_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'probe.modelfp');
const MODELFP_STUB_CONTENT = JSON.stringify({ kind: 'orc-model-fingerprint', version: 1, title: 'Model Fingerprint' }, null, 2) + '\n';

let activeWorker = null;

export default async function activate(orca) {
  activeWorker = await startWorker(orca);
}

export async function deactivate() {
  const w = activeWorker;
  activeWorker = null;
  await w?.stop();
}

function jsonBytes(val) {
  return Buffer.byteLength(JSON.stringify(val), 'utf8');
}

function countJsonObjects(value) {
  let count = 0;
  const stack = [value];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object') continue;
    count += 1;
    if (Array.isArray(cur)) {
      for (let i = 0; i < cur.length; i++) {
        if (cur[i] && typeof cur[i] === 'object') stack.push(cur[i]);
      }
    } else {
      for (const v of Object.values(cur)) {
        if (v && typeof v === 'object') stack.push(v);
      }
    }
  }
  return count;
}

function clipText(val, maxLen = 200) {
  const s = String(val ?? '');
  return s.length <= maxLen ? s : `${s.slice(0, Math.max(0, maxLen - 1))}\u2026`;
}

function sanitizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const thinking = finiteOrNull(raw.thinkingTokens ?? raw.thinking_tokens);
  return {
    inputTokens: Number(raw.inputTokens ?? raw.input_tokens) || 0,
    outputTokens: Number(raw.outputTokens ?? raw.output_tokens) || 0,
    cacheReadTokens: Number(raw.cacheReadTokens ?? raw.cache_read_tokens) || 0,
    ...(thinking !== null && thinking > 0 ? { thinkingTokens: thinking } : {}),
  };
}

function formatApiAccountLabel(apiProfile) {
  let host = '';
  try {
    host = new URL(apiProfile?.baseUrl || '').host;
  } catch {
    host = '';
  }
  const name = String(apiProfile?.name || '').trim();
  if (name && host && name.toLowerCase() !== host.toLowerCase()) {
    return clipText(`${name} (${host})`, 120);
  }
  return clipText(name || host, 120);
}

export function sanitizeHistoryRecord(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const engine = clipText(rec.engine, 24);
  const isTraceOne = engine === 'traceone';
  const v = rec.verdict && typeof rec.verdict === 'object' ? rec.verdict : {};

  const support = finiteOrNull(v.support);
  // Heal legacy v0.1 TraceOne records where Number(null) coerced probability to 0.
  const probability = isTraceOne ? null : finiteOrNull(v.probability);
  const threshold = finiteOrNull(v.threshold);

  const rawCandidates = Array.isArray(v.topCandidates) ? v.topCandidates.slice(0, 6) : [];
  const candidates = rawCandidates.map((c) => {
    const cProb = isTraceOne ? null : finiteOrNull(c.probability);
    let relShare = finiteOrNull(c.relativeShare);
    if (relShare === null && !isTraceOne) relShare = cProb;
    if (relShare === null && isTraceOne && rawCandidates.length === 1 && support !== null) {
      relShare = support;
    }
    const model = clipText(c.model, 100);
    const displayName = clipText(
      isTraceOne ? formatCanonicalModelLabel(model || c.displayName) : (c.displayName || formatCanonicalModelLabel(model)),
      100
    );
    return {
      model,
      displayName,
      family: clipText(c.family, 40),
      familyName: clipText(c.familyName, 40),
      score: finiteOrNull(c.score) ?? 0,
      probability: cProb,
      relativeShare: relShare,
      isExpected: Boolean(c.isExpected),
    };
  });

  const predictedModel = clipText(v.predictedModel, 120);
  const predictedName = clipText(
    isTraceOne && predictedModel ? formatCanonicalModelLabel(predictedModel) : (v.predictedName || formatCanonicalModelLabel(predictedModel)),
    120
  );

  const samples = Array.isArray(rec.samples)
    ? rec.samples.slice(0, 3).map((s) => ({
        index: Number(s.index) || 0,
        state: clipText(s.state, 24),
        attempts: Number(s.attempts) || 0,
        parsedCount: Number(s.parsedCount) || 0,
        expectedCount: Number(s.expectedCount) || 0,
        durationMs: finiteOrNull(s.durationMs),
        responseModel: s.responseModel ? clipText(s.responseModel, 100) : null,
        usage: sanitizeUsage(s.usage),
        error: s.error ? clipText(s.error, 180) : null,
      }))
    : [];

  return {
    id: clipText(rec.id || randomUUID(), 64),
    at: Number(rec.at) || Date.now(),
    channel: clipText(rec.channel, 24),
    engine,
    platform: rec.platform ? clipText(rec.platform, 24) : null,
    agent: rec.agent ? clipText(rec.agent, 24) : null,
    account: rec.account ? clipText(rec.account, 120) : '',
    effort: rec.effort ? clipText(rec.effort, 32) : '',
    durationMs: finiteOrNull(rec.durationMs),
    bankBuiltAt: rec.bankBuiltAt ? clipText(rec.bankBuiltAt, 64) : null,
    verdict: {
      status: clipText(v.status || 'inconclusive', 24),
      severity: clipText(v.severity || 'neutral', 16),
      matched: Boolean(v.matched),
      downgraded: Boolean(v.downgraded),
      tierRelation: clipText(v.tierRelation || 'unknown', 24),
      expectedModel: clipText(v.expectedModel, 120),
      expectedCanonical: clipText(v.expectedCanonical, 120),
      expectedCovered: Boolean(v.expectedCovered),
      predictedModel,
      predictedCanonical: clipText(v.predictedCanonical, 120),
      predictedName,
      predictedFamily: clipText(v.predictedFamily, 60),
      probability,
      support,
      threshold,
      modelLike: v.modelLike !== false,
      usedOutputs: Number(v.usedOutputs) || 0,
      totalOutputs: Number(v.totalOutputs) || 0,
      reasonCode: clipText(v.reasonCode || 'unknown', 48),
      detail: clipText(v.detail, 260),
      topCandidates: candidates,
    },
    samples,
  };
}

function minimumDubiasNumbers(expected) {
  return Math.max(80, Math.ceil((Number(expected) || 300) * 0.55));
}

function compactBatchForIpc(batch) {
  if (!batch) return null;
  return {
    id: batch.id,
    mode: batch.mode,
    label: clipText(batch.label, 80),
    startedAt: batch.startedAt,
    finishedAt: batch.finishedAt,
    running: Boolean(batch.running),
    cancelled: Boolean(batch.cancelled),
    total: batch.total,
    completed: batch.completed,
    currentIndex: batch.currentIndex,
    items: (batch.items || []).map((it) => ({
      index: it.index,
      model: clipText(it.model, 100),
      agent: clipText(it.agent || it.raw?.agent || '', 24),
      modelLabel: clipText(it.modelLabel, 100),
      effort: clipText(it.effort, 32),
      engine: clipText(it.engine, 24),
      status: it.status,
      startedAt: finiteOrNull(it.startedAt),
      recordId: it.record?.id || null,
      verdictStatus: it.record?.verdict?.status || null,
      predictedName: it.record?.verdict?.predictedName || null,
      probability: finiteOrNull(it.record?.verdict?.probability),
      support: finiteOrNull(it.record?.verdict?.support),
      durationMs: finiteOrNull(it.record?.durationMs),
      thinkingTokens: (it.record?.samples || []).reduce((sum, s) => sum + (Number(s?.usage?.thinkingTokens) || 0), 0),
      error: it.error ? clipText(it.error, 140) : null,
      samples: (it.samples || []).slice(0, 3).map((s) => ({
        index: s.index,
        state: s.state,
        attempts: s.attempts,
        parsedCount: s.parsedCount,
        expectedCount: s.expectedCount,
        durationMs: finiteOrNull(s.durationMs),
        error: s.error ? clipText(s.error, 100) : null,
      })),
    })),
  };
}

export async function startWorker(
  orca,
  {
    now = () => Date.now(),
    home,
    orcaBin = '',
    dubiasEngine = null,
    traceOneEngine = null,
    contextDetector = null,
    runCliProbeFn = runCliProbe,
    runTraceOneApiFn = runTraceOneApiProbe,
    detectClisFn = detectAvailableClis,
    notifyMs = 450,
  } = {}
) {
  const dubias = dubiasEngine || createDubiasEngine({ home, now });
  const traceOne = traceOneEngine || createTraceOneEngine();
  const detector = contextDetector || createOrcaContextDetector({ home, orcaBin, now });

  let settings = {
    at: -Infinity,
    language: 'auto',
    theme: 'auto',
    defaultEngine: 'auto',
    passThresholdPct: 80,
    dubiasConcurrency: 1,
    probeTimeoutSeconds: 150,
    claudeDir: '',
    codexDir: '',
  };
  let workspacesCache = { at: -Infinity, rows: [] };
  let context = null;
  let historyCache = null;
  let activeRun = null; // { id, controller, startedAt, promise }
  let activeBatch = null;
  let lastBatch = null;
  let notifyTimer = null;
  let lastProgressPostAt = 0;
  let stopped = false;
  let chain = Promise.resolve();
  const disposables = [];

  const log = (msg) => {
    try {
      orca.log?.(`Model Fingerprint: ${msg}`);
    } catch {
      // ignore logging failures
    }
  };

  const has = (method) => {
    try {
      return orca.host?.has?.(method) === true;
    } catch {
      return false;
    }
  };

  const call = async (method, params) => {
    if (!has(method) || stopped) return null;
    try {
      return params === undefined ? await orca.host.call(method) : await orca.host.call(method, params);
    } catch (err) {
      log(`${method} failed: ${err?.code ?? ''} ${err?.message ?? err}`);
      return null;
    }
  };

  function post(event, payload) {
    if (stopped) return;
    try {
      orca.panels?.post?.(event, payload);
    } catch {
      // panel may not be open
    }
  }

  function postProgressThrottled(payload, force = false) {
    const t = now();
    if (!force && t - lastProgressPostAt < 220) return;
    lastProgressPostAt = t;
    post('fp.progress', payload);
  }

  async function readSettings(force = false) {
    if (!force && now() - settings.at < SETTINGS_TTL_MS) return settings;
    const raw = (await call('settings.get'))?.settings ?? {};
    const next = {
      at: now(),
      language: ['auto', 'zh-CN', 'en'].includes(raw.language) ? raw.language : 'auto',
      theme: ['auto', 'light', 'dark'].includes(raw.theme) ? raw.theme : 'auto',
      defaultEngine: ['auto', 'dubias', 'traceone'].includes(raw.defaultEngine) ? raw.defaultEngine : 'auto',
      passThresholdPct: Math.max(50, Math.min(95, Number(raw.passThresholdPct) || 80)),
      dubiasConcurrency: Math.max(1, Math.min(3, Number(raw.dubiasConcurrency) || 1)),
      probeTimeoutSeconds: Math.max(30, Math.min(300, Number(raw.probeTimeoutSeconds) || 150)),
      claudeDir: typeof raw.claudeDir === 'string' ? raw.claudeDir.trim() : '',
      codexDir: typeof raw.codexDir === 'string' ? raw.codexDir.trim() : '',
    };
    if (next.claudeDir !== settings.claudeDir || next.codexDir !== settings.codexDir) {
      detector.setDirs({ claudeDir: next.claudeDir, codexDir: next.codexDir });
    }
    settings = next;
    return settings;
  }

  async function readStorage(key, fallback) {
    if (orca.storage?.get) {
      try {
        const val = await orca.storage.get(key);
        return val === null || val === undefined ? fallback : val;
      } catch {
        return fallback;
      }
    }
    const res = await call('storage.get', { key });
    const val = res?.value;
    return val === null || val === undefined ? fallback : val;
  }

  async function writeStorage(key, value) {
    if (orca.storage?.set) {
      try {
        await orca.storage.set(key, value);
        return true;
      } catch (err) {
        log(`storage.set(${key}) failed: ${err?.message ?? err}`);
        return false;
      }
    }
    const res = await call('storage.set', { key, value });
    return res?.ok === true;
  }

  async function readSecret(key) {
    if (orca.secrets?.get) {
      try {
        const val = await orca.secrets.get(key);
        return typeof val === 'string' && val.length > 0 ? val : null;
      } catch {
        return null;
      }
    }
    const res = await call('secrets.get', { key });
    return typeof res?.value === 'string' && res.value.length > 0 ? res.value : null;
  }

  async function writeSecret(key, value) {
    if (orca.secrets?.set) {
      try {
        await orca.secrets.set(key, value);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: String(err?.message || err || 'secrets_write_failed') };
      }
    }
    const res = await call('secrets.set', { key, value });
    return res?.ok === true ? { ok: true } : { ok: false, error: 'secrets_unavailable' };
  }

  async function deleteSecret(key) {
    if (orca.secrets?.delete) {
      try {
        await orca.secrets.delete(key);
        return { ok: true };
      } catch {
        return { ok: false };
      }
    }
    const res = await call('secrets.delete', { key });
    return { ok: res?.ok === true };
  }

  async function readHistory() {
    if (historyCache) return historyCache;
    const raw = await readStorage(STORAGE_KEYS.history, []);
    const list = Array.isArray(raw)
      ? raw.map(sanitizeHistoryRecord).filter(Boolean).slice(0, HISTORY_MAX_ITEMS)
      : [];
    historyCache = list;
    return historyCache;
  }

  async function saveHistoryRecord(record, { statusOverride = null } = {}) {
    const clean = sanitizeHistoryRecord(record);
    if (!clean) return await readHistory();
    const prev = await readHistory();
    const next = [clean, ...prev.filter((r) => r.id !== clean.id)].slice(0, HISTORY_MAX_ITEMS);
    while (next.length > 1 && jsonBytes(next) > HISTORY_MAX_BYTES) {
      next.pop();
    }
    historyCache = next;
    await writeStorage(STORAGE_KEYS.history, next);
    await updateStatusBar(statusOverride || clean);
    return next;
  }

  async function readApiProfile() {
    const raw = await readStorage(STORAGE_KEYS.apiProfile, null);
    if (!raw || typeof raw !== 'object') {
      return { name: '', baseUrl: '', api: 'responses', model: '', effort: 'low' };
    }
    return {
      name: typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '',
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.slice(0, 260) : '',
      api: ['responses', 'chat_completions', 'messages', 'gemini'].includes(raw.api) ? raw.api : 'responses',
      model: typeof raw.model === 'string' ? raw.model.slice(0, 120) : '',
      effort: typeof raw.effort === 'string' ? raw.effort.slice(0, 32) : 'low',
    };
  }

  async function updateStatusBar(latestRecord) {
    if (!has('statusBar.update')) return;
    if (!latestRecord?.verdict) {
      await call('statusBar.update', {
        id: 'model-fingerprint',
        text: 'FP: Ready',
        tone: 'neutral',
        tooltip: 'Model Fingerprint — click to open panel',
      });
      return;
    }
    const v = latestRecord.verdict;
    const style = STATUS_BAR_LABELS[v.status] || STATUS_BAR_LABELS.inconclusive;
    const expected = v.expectedModel || '—';
    const pred = v.predictedName || v.predictedModel || '—';
    const metric = v.probability !== null
      ? ` (${(v.probability * 100).toFixed(1)}%)`
      : v.support !== null
        ? ` (support ${(v.support * 100).toFixed(1)}%)`
        : '';
    const tooltip = clipText(`Model Fingerprint: ${v.status.toUpperCase()} — ${expected} → ${pred}${metric}`, 240);
    await call('statusBar.update', {
      id: 'model-fingerprint',
      text: style.text,
      tone: style.tone,
      tooltip,
    });
  }

  async function listWorkspaces() {
    if (now() - workspacesCache.at < WORKSPACES_TTL_MS) return workspacesCache.rows;
    const res = (await call('workspace.list', { includeStatus: true })) ?? (await call('workspace.list'));
    const rows = Array.isArray(res?.workspaces) ? res.workspaces.filter((r) => r && typeof r.id === 'string') : [];
    workspacesCache = { at: now(), rows };
    return rows;
  }

  function findFocusedWorkspace(rows, ctx) {
    if (!ctx) return null;
    return (
      rows.find((r) => ctx.workspaceId && r.id === ctx.workspaceId) ||
      rows.find((r) => r.name === ctx.displayName && (r.branch ?? '') === (ctx.branch ?? '')) ||
      rows.find((r) => r.name === ctx.displayName) ||
      null
    );
  }

  function resolveEngineChoice(requestedEngine, { channel, agent, model, api }) {
    if (requestedEngine === 'traceone') {
      if (channel === 'cli' && agent === 'claude') return 'dubias';
      if (channel === 'api' && api === 'gemini') return 'dubias';
      return 'traceone';
    }
    if (requestedEngine === 'dubias') return 'dubias';

    // Auto routing: choose TraceOne only when the target model is explicitly covered.
    if (channel === 'cli' && agent === 'codex') {
      return !model || isModelCovered(model, traceOne.getRoutes('codex'), { engine: 'traceone' })
        ? 'traceone'
        : 'dubias';
    }
    if (channel === 'cli' && agent === 'agy') {
      return model && isModelCovered(model, traceOne.getRoutes('antigravity'), { engine: 'traceone' })
        ? 'traceone'
        : 'dubias';
    }
    return 'dubias';
  }

  async function buildSnapshot(input = {}) {
    const force = input?.force === true;
    const cfg = await readSettings(force);
    context = (await call('workspace.readContext')) ?? context;
    const rows = await listWorkspaces();
    const activeWorkspace = findFocusedWorkspace(rows, context);
    const clis = detectClisFn();

    const [agentsRes, dubiasStatus, history, apiProfile, savedKey] = await Promise.all([
      call('agents.list', activeWorkspace?.id ? { workspaceId: activeWorkspace.id } : undefined),
      dubias.getStatus(),
      readHistory(),
      readApiProfile(),
      readSecret(SECRET_KEYS.apiKey),
    ]);

    const liveAgents = Array.isArray(agentsRes?.agents) ? agentsRes.agents : [];
    const enriched = await detector.discoverActiveTargets({
      workspace: activeWorkspace,
      liveAgents,
      clis,
      force,
    });

    const traceOneStatus = traceOne.getStatus();
    if (history.length > 0 && !activeBatch) await updateStatusBar(history[0]);

    const payload = {
      generatedAt: now(),
      settings: {
        language: cfg.language,
        theme: cfg.theme,
        defaultEngine: cfg.defaultEngine,
        passThresholdPct: cfg.passThresholdPct,
        dubiasConcurrency: cfg.dubiasConcurrency,
        probeTimeoutSeconds: cfg.probeTimeoutSeconds,
      },
      workspace: activeWorkspace
        ? {
            id: activeWorkspace.id,
            name: clipText(activeWorkspace.name, 100),
            branch: clipText(activeWorkspace.branch ?? '', 100),
          }
        : null,
      terminals: Array.isArray(context?.terminals)
        ? context.terminals.slice(0, 20).map((t) => ({ id: t.id, title: clipText(t.title || t.id, 80) }))
        : [],
      clis,
      subscriptions: enriched.subscriptions || [],
      targets: enriched.targets,
      defaultTarget: enriched.defaultTarget,
      defaults: enriched.defaults,
      modelCatalogs: {
        codex: (enriched.modelCatalogs?.codex || []).slice(0, 60),
        agy: (enriched.modelCatalogs?.agy || []).slice(0, 60),
        claude: (enriched.modelCatalogs?.claude || []).slice(0, 60),
      },
      engines: {
        dubias: {
          available: dubiasStatus.available,
          loaded: dubiasStatus.loaded,
          updating: dubiasStatus.updating,
          builtAt: dubiasStatus.builtAt,
          modelCount: dubiasStatus.modelCount,
          sizeBytes: dubiasStatus.sizeBytes,
          updatedAt: dubiasStatus.updatedAt,
          lastError: dubiasStatus.lastError,
        },
        traceone: traceOneStatus,
      },
      apiProfile,
      hasApiKey: Boolean(savedKey),
      activeRun: activeRun ? { id: activeRun.id, startedAt: activeRun.startedAt } : null,
      batch: compactBatchForIpc(activeBatch || lastBatch),
      history,
    };

    if (jsonBytes(payload) >= ANSWER_MAX_BYTES || countJsonObjects(payload) >= ANSWER_MAX_OBJECTS) {
      payload.history = payload.history.slice(0, 20);
      payload.modelCatalogs.codex = payload.modelCatalogs.codex.slice(0, 25);
      payload.modelCatalogs.agy = payload.modelCatalogs.agy.slice(0, 25);
      payload.modelCatalogs.claude = payload.modelCatalogs.claude.slice(0, 25);
    }
    return payload;
  }

  async function executeSingleItem(input = {}, { controller, runId, onSampleProgress } = {}) {
    const cfg = await readSettings();
    const channel = input?.channel === 'api' ? 'api' : 'cli';
    const agent = ['codex', 'claude', 'agy'].includes(input?.agent) ? input.agent : 'codex';
    const modelRaw = typeof input?.model === 'string' ? input.model.trim() : '';
    const effort = typeof input?.effort === 'string' ? input.effort.trim().toLowerCase() : '';
    const expectedModel = isPlaceholderModel(modelRaw) ? '' : modelRaw;
    const requestedEngine = ['auto', 'dubias', 'traceone'].includes(input?.engine)
      ? input.engine
      : cfg.defaultEngine;
    const engine = resolveEngineChoice(requestedEngine, {
      channel,
      agent,
      model: expectedModel,
      api: input?.api,
    });
    const timeoutMs = cfg.probeTimeoutSeconds * 1000;
    const passThreshold = cfg.passThresholdPct / 100;
    const concurrency = Math.max(1, Math.min(3, Number(input?.concurrency) || cfg.dubiasConcurrency || 1));
    const startedAt = now();

    let apiProfile = null;
    let apiKey = '';
    if (channel === 'api') {
      const storedProfile = await readApiProfile();
      apiProfile = {
        name: String(input?.name ?? storedProfile.name ?? '').trim().slice(0, 60),
        baseUrl: String(input?.baseUrl ?? storedProfile.baseUrl ?? '').trim(),
        api: ['responses', 'chat_completions', 'messages', 'gemini'].includes(input?.api)
          ? input.api
          : storedProfile.api,
        model: expectedModel || storedProfile.model,
        effort: effort || storedProfile.effort,
      };
      const urlCheck = validateBaseUrl(apiProfile.baseUrl);
      if (!urlCheck.ok) return { ok: false, error: urlCheck.error };
      apiProfile.baseUrl = urlCheck.url;
      if (!apiProfile.model) return { ok: false, error: 'missing_model' };

      const inlineKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : '';
      apiKey = inlineKey || (await readSecret(SECRET_KEYS.apiKey)) || '';
    }

    const traceOnePlatform =
      channel === 'cli' && agent === 'agy'
        ? 'antigravity'
        : inferTraceOnePlatform(apiProfile?.model || expectedModel) === 'antigravity'
          ? 'antigravity'
          : 'codex';

    if (engine === 'dubias') {
      onSampleProgress?.({ phase: 'loading_bank', engine, message: 'Preparing Dubias reference bank...' });
      try {
        await dubias.ensureLoaded({
          onStatus: (st) => onSampleProgress?.({ ...st, engine }),
        });
      } catch (err) {
        return { ok: false, error: `bank_unavailable: ${clipText(err?.message || err, 160)}` };
      }
    }

    let record = null;

    if (channel === 'api' && engine === 'dubias') {
      onSampleProgress?.({ phase: 'probing', engine, samples: [] });
      const apiRes = await dubias.detectApi(
        {
          baseUrl: apiProfile.baseUrl,
          apiKey,
          model: apiProfile.model,
          api: apiProfile.api,
          effort: apiProfile.effort || undefined,
          count: 3,
          parallel: concurrency,
          timeout: cfg.probeTimeoutSeconds,
        },
        {
          signal: controller.signal,
          onSample: (idx, sample) => {
            onSampleProgress?.({
              phase: 'probing',
              engine,
              sampleUpdate: {
                index: idx,
                state: sample.state,
                parsedCount: sample.count,
                expectedCount: sample.expected_count,
                error: sample.error,
              },
            });
          },
        }
      );

      if (controller.signal.aborted) return { ok: false, error: 'aborted' };

      const verdict = evaluateDubiasVerdict({
        expectedModel: apiProfile.model,
        analysis: apiRes.analysis,
        bankModelIds: apiRes.bankModelIds,
        passThreshold,
        totalOutputs: 3,
      });

      record = {
        id: runId,
        at: now(),
        channel: 'api',
        engine: 'dubias',
        platform: apiProfile.api,
        agent: null,
        account: formatApiAccountLabel(apiProfile),
        effort: apiProfile.effort || '',
        durationMs: now() - startedAt,
        bankBuiltAt: apiRes.builtAt,
        verdict,
        samples: (apiRes.samples || []).map((s, idx) => ({
          index: idx,
          state: s.state,
          attempts: 1,
          parsedCount: s.count,
          expectedCount: s.expected_count,
          durationMs: s.first_byte_ms ?? null,
          responseModel: s.response_model ?? null,
          usage: null,
          error: s.error ?? null,
        })),
      };
    } else if (engine === 'traceone') {
      const challenges = [{ id: 'traceone-48', expected_count: 48, prompt: traceOne.getPrompt() }];
      onSampleProgress?.({ phase: 'probing', engine, samples: [] });

      const samples = await executeProbePool({
        challenges,
        concurrency: 1,
        maxAttempts: 2,
        signal: controller.signal,
        validateSample: (text) => {
          const count = traceOne.countPairsPreview(text);
          return { accepted: count >= 47, count, error: count >= 47 ? null : 'invalid_pairs_format' };
        },
        runOne: async (ch) =>
          channel === 'api'
            ? await runTraceOneApiFn({
                baseUrl: apiProfile.baseUrl,
                apiKey,
                model: apiProfile.model,
                api: apiProfile.api,
                effort: apiProfile.effort,
                prompt: ch.prompt,
                timeoutMs,
                signal: controller.signal,
              })
            : await runCliProbeFn({
                cli: agent,
                prompt: ch.prompt,
                model: expectedModel,
                effort,
                timeoutMs,
                signal: controller.signal,
              }),
        onProgress: (snap) => {
          onSampleProgress?.({
            phase: 'probing',
            engine,
            samples: snap.map((s) => ({
              index: s.index,
              state: s.state,
              attempts: s.attempts,
              parsedCount: s.parsedCount,
              expectedCount: s.expectedCount,
              durationMs: s.durationMs,
              error: s.error,
            })),
          });
        },
      });

      if (controller.signal.aborted) return { ok: false, error: 'aborted' };

      const first = samples[0];
      const t1Res = first?.text
        ? await traceOne.analyze({ text: first.text, platform: traceOnePlatform })
        : { path: 'invalid', valid: false, used: 0, label: null, closed: null, candidates: [], bankModelIds: traceOne.getRoutes(traceOnePlatform) };
      const effectiveExpected = expectedModel || first?.responseModel || '';
      const verdict = evaluateTraceOneVerdict({
        expectedModel: effectiveExpected,
        result: t1Res,
        platform: traceOnePlatform,
        bankModelIds: t1Res.bankModelIds,
      });

      record = {
        id: runId,
        at: now(),
        channel,
        engine: 'traceone',
        platform: traceOnePlatform,
        agent: channel === 'cli' ? agent : null,
        account: channel === 'api' ? formatApiAccountLabel(apiProfile) : (input?.account || ''),
        effort,
        durationMs: now() - startedAt,
        bankBuiltAt: null,
        verdict,
        samples,
      };
    } else {
      // CLI + Dubias (3 independent integer challenges)
      const challenges = dubias.generateChallenges(3);
      onSampleProgress?.({ phase: 'probing', engine, samples: [] });

      const samples = await executeProbePool({
        challenges,
        concurrency,
        maxAttempts: 3,
        signal: controller.signal,
        validateSample: (text, ch) => {
          const count = dubias.parseNumbers(text).length;
          const min = minimumDubiasNumbers(ch.expected_count);
          return { accepted: count >= min, count, error: count >= min ? null : 'insufficient_numbers' };
        },
        runOne: async (ch) =>
          await runCliProbeFn({
            cli: agent,
            prompt: ch.prompt,
            model: expectedModel,
            effort,
            timeoutMs,
            signal: controller.signal,
          }),
        onProgress: (snap) => {
          onSampleProgress?.({
            phase: 'probing',
            engine,
            samples: snap.map((s) => ({
              index: s.index,
              state: s.state,
              attempts: s.attempts,
              parsedCount: s.parsedCount,
              expectedCount: s.expectedCount,
              durationMs: s.durationMs,
              error: s.error,
            })),
          });
        },
      });

      if (controller.signal.aborted) return { ok: false, error: 'aborted' };

      const outputs = samples.map((s, idx) => ({
        text: s.text || '',
        expected_count: challenges[idx].expected_count,
      }));
      const analyzed = await dubias.analyze(outputs, { strict: false });
      const observedModel = samples.find((s) => s.responseModel)?.responseModel || '';
      // For Claude CLI short aliases (opus/sonnet/haiku/fable), prefer concrete responseModel for coverage checks.
      const effectiveExpected =
        (isClaudeAlias(expectedModel) && observedModel) ? observedModel : (expectedModel || observedModel);
      const verdict = evaluateDubiasVerdict({
        expectedModel: effectiveExpected,
        analysis: analyzed.analysis,
        bankModelIds: analyzed.bankModelIds,
        passThreshold,
        totalOutputs: 3,
      });

      record = {
        id: runId,
        at: now(),
        channel: 'cli',
        engine: 'dubias',
        platform: agent,
        agent,
        account: input?.account || '',
        effort,
        durationMs: now() - startedAt,
        bankBuiltAt: analyzed.builtAt,
        verdict,
        samples,
      };
    }

    return { ok: true, record: sanitizeHistoryRecord(record) };
  }

  async function runFingerprintHandler(input = {}) {
    if (activeRun) return { ok: false, error: 'run_in_progress' };

    const runId = randomUUID();
    const startedAt = now();
    const controller = new AbortController();
    activeRun = { id: runId, controller, startedAt };

    try {
      const res = await executeSingleItem(input, {
        controller,
        runId,
        onSampleProgress: (extra) => {
          postProgressThrottled({ runId, startedAt, ...extra }, extra.phase !== 'probing');
        },
      });
      if (!res.ok) return res;
      const history = await saveHistoryRecord(res.record);
      return { ok: true, record: history[0], history };
    } catch (err) {
      log(`fp.run error: ${err?.stack ?? err}`);
      return { ok: false, error: clipText(err?.message || err || 'probe_failed', 220) };
    } finally {
      if (activeRun?.id === runId) activeRun = null;
      postProgressThrottled({ phase: 'idle', runId }, true);
    }
  }

  function worstRecordOfBatch(batch) {
    let worst = null;
    let bestRank = -1;
    for (const it of batch?.items || []) {
      if (!it.record?.verdict) continue;
      const rank = SEVERITY_RANK[it.record.verdict.status] ?? 0;
      if (rank > bestRank) {
        bestRank = rank;
        worst = it.record;
      }
    }
    return worst;
  }

  async function runBatchHandler(input = {}) {
    if (activeRun) return { ok: false, error: 'run_in_progress' };
    const rawItems = Array.isArray(input?.items) ? input.items.slice(0, BATCH_MAX_ITEMS) : [];
    if (rawItems.length === 0) return { ok: false, error: 'empty_batch' };

    const cfg = await readSettings();
    const batchId = randomUUID();
    const startedAt = now();
    const controller = new AbortController();
    const mode = ['single', 'subset', 'all-efforts', 'all-models'].includes(input?.mode) ? input.mode : 'single';
    const label = clipText(input?.label || mode, 80);

    const prepared = rawItems.map((it, index) => {
      const channel = it?.channel === 'api' ? 'api' : 'cli';
      const agent = ['codex', 'claude', 'agy'].includes(it?.agent) ? it.agent : 'codex';
      const model = String(it?.model || '').trim();
      const effort = String(it?.effort || '').trim().toLowerCase();
      const requestedEngine = ['auto', 'dubias', 'traceone'].includes(it?.engine) ? it.engine : cfg.defaultEngine;
      const engine = resolveEngineChoice(requestedEngine, {
        channel,
        agent,
        model: isPlaceholderModel(model) ? '' : model,
        api: it?.api,
      });
      return {
        index,
        raw: { ...it, channel, agent, model, effort, engine },
        agent,
        model,
        modelLabel: formatModelLabel(model),
        effort,
        engine,
        status: 'queued',
        startedAt: null,
        record: null,
        error: null,
        samples: [],
      };
    });

    activeBatch = {
      id: batchId,
      mode,
      label,
      startedAt,
      finishedAt: null,
      running: true,
      cancelled: false,
      total: prepared.length,
      completed: 0,
      currentIndex: 0,
      items: prepared,
    };

    const runPromise = (async () => {
      try {
        for (let i = 0; i < activeBatch.items.length; i++) {
          if (controller.signal.aborted) {
            activeBatch.cancelled = true;
            for (let j = i; j < activeBatch.items.length; j++) {
              if (activeBatch.items[j].status === 'queued') activeBatch.items[j].status = 'cancelled';
            }
            break;
          }
          const item = activeBatch.items[i];
          activeBatch.currentIndex = i;
          item.status = 'running';
          item.startedAt = now();
          postProgressThrottled({ phase: 'probing', batch: compactBatchForIpc(activeBatch) }, true);

          const res = await executeSingleItem(item.raw, {
            controller,
            runId: randomUUID(),
            onSampleProgress: (extra) => {
              if (Array.isArray(extra.samples)) item.samples = extra.samples;
              postProgressThrottled({
                phase: extra.phase || 'probing',
                message: extra.message || '',
                batch: compactBatchForIpc(activeBatch),
              }, extra.phase === 'downloading_bank' || extra.phase === 'updating_bank');
            },
          });

          if (controller.signal.aborted || res.error === 'aborted') {
            item.status = 'cancelled';
            item.error = 'aborted';
            activeBatch.cancelled = true;
            for (let j = i + 1; j < activeBatch.items.length; j++) {
              if (activeBatch.items[j].status === 'queued') activeBatch.items[j].status = 'cancelled';
            }
            break;
          }

          if (res.ok && res.record) {
            item.status = 'done';
            item.record = res.record;
            item.error = null;
            activeBatch.completed += 1;
            const worst = worstRecordOfBatch(activeBatch);
            await saveHistoryRecord(res.record, { statusOverride: worst });
          } else {
            item.status = 'failed';
            item.error = clipText(res.error || 'probe_failed', 160);
            activeBatch.completed += 1;
          }
          postProgressThrottled({
            phase: 'probing',
            batch: compactBatchForIpc(activeBatch),
            history: await readHistory(),
          }, true);
        }
      } catch (err) {
        log(`fp.runBatch error: ${err?.stack ?? err}`);
      } finally {
        activeBatch.running = false;
        activeBatch.finishedAt = now();
        lastBatch = activeBatch;
        const doneBatch = compactBatchForIpc(lastBatch);
        activeBatch = null;
        if (activeRun?.id === batchId) activeRun = null;
        post('fp.progress', { phase: 'idle', batch: doneBatch, history: await readHistory() });
      }
    })();

    activeRun = { id: batchId, controller, startedAt, promise: runPromise };
    return {
      ok: true,
      started: true,
      runId: batchId,
      total: prepared.length,
      batch: compactBatchForIpc(activeBatch),
    };
  }

  async function selectAccountHandler(input = {}) {
    if (activeRun) return { ok: false, error: 'run_in_progress' };
    const agent = String(input?.agent || '').trim();
    const accountId = String(input?.accountId || '').trim();
    const res = await detector.selectAccount(agent, accountId);
    if (!res.ok) return res;
    const snap = await buildSnapshot({ force: true });
    return { ok: true, snapshot: snap };
  }

  async function generateManualHandler(input = {}) {
    const engine = input?.engine === 'traceone' ? 'traceone' : 'dubias';
    if (engine === 'traceone') {
      return {
        ok: true,
        engine,
        challenges: [{ id: 'traceone-48', expected_count: 48, prompt: traceOne.getPrompt() }],
      };
    }
    return {
      ok: true,
      engine,
      challenges: dubias.generateChallenges(3),
    };
  }

  async function pushPromptHandler(input = {}) {
    const prompt = typeof input?.prompt === 'string' ? input.prompt : '';
    if (!prompt.trim()) return { ok: false, error: 'empty_prompt' };
    if (!has('terminal.sendText')) return { ok: false, error: 'terminal_send_unavailable' };

    context = (await call('workspace.readContext')) ?? context;
    const requestedId = typeof input?.terminalId === 'string' && input.terminalId ? input.terminalId : null;
    const terminals = Array.isArray(context?.terminals) ? context.terminals : [];
    const targetTerminal = requestedId
      ? terminals.find((t) => t.id === requestedId) || { id: requestedId }
      : terminals[0];
    if (!targetTerminal?.id) return { ok: false, error: 'no_active_terminal' };

    let supportsBracketed = false;
    if (has('agents.list')) {
      const agentsRes = await call('agents.list');
      const live = Array.isArray(agentsRes?.agents) ? agentsRes.agents : [];
      const matched = live.find((a) => a.terminalId === targetTerminal.id);
      if (matched && KNOWN_AGENT_TUIS.has(String(matched.agent || '').toLowerCase())) {
        supportsBracketed = true;
      }
    }

    const formatted = formatTerminalPayload(prompt, { supportsBracketedPaste: supportsBracketed });
    if (formatted.exceedsLimit) {
      return { ok: false, error: 'prompt_too_long', chars: formatted.charsSent, limit: formatted.limit };
    }
    const res = await call('terminal.sendText', {
      terminalId: targetTerminal.id,
      text: formatted.text,
      enter: false,
    });
    return {
      ok: res?.accepted === true,
      terminalId: targetTerminal.id,
      mode: formatted.mode,
      charsSent: formatted.charsSent,
    };
  }

  async function scoreManualHandler(input = {}) {
    const cfg = await readSettings();
    const engine = input?.engine === 'traceone' ? 'traceone' : 'dubias';
    const expectedModel = isPlaceholderModel(input?.expectedModel) ? '' : String(input.expectedModel).trim();
    const platform = input?.platform === 'antigravity' ? 'antigravity' : 'codex';
    const passThreshold = cfg.passThresholdPct / 100;

    try {
      if (engine === 'traceone') {
        const text = String(input?.text ?? '');
        const t1Res = await traceOne.analyze({ text, platform });
        const verdict = evaluateTraceOneVerdict({
          expectedModel,
          result: t1Res,
          platform,
          bankModelIds: t1Res.bankModelIds,
        });
        const record = {
          id: randomUUID(),
          at: now(),
          channel: 'manual',
          engine: 'traceone',
          platform,
          agent: platform === 'antigravity' ? 'agy' : 'codex',
          account: 'manual',
          effort: String(input?.effort || ''),
          durationMs: null,
          bankBuiltAt: null,
          verdict,
          samples: [
            {
              index: 0,
              state: t1Res.path === 'invalid' ? 'failed' : 'complete',
              attempts: 1,
              parsedCount: t1Res.used,
              expectedCount: 48,
              durationMs: null,
              error: t1Res.path === 'invalid' ? 'invalid_pairs_format' : null,
            },
          ],
        };
        const history = await saveHistoryRecord(record);
        return { ok: true, record: history[0], history };
      }

      const rawOutputs = Array.isArray(input?.outputs) ? input.outputs.slice(0, 3) : [];
      if (rawOutputs.length === 0) return { ok: false, error: 'no_outputs' };
      const outputs = rawOutputs.map((o) => ({
        text: String(o?.text ?? ''),
        expected_count: Math.max(100, Math.min(500, Number(o?.expected_count) || 300)),
      }));
      const analyzed = await dubias.analyze(outputs, { strict: false });
      const verdict = evaluateDubiasVerdict({
        expectedModel,
        analysis: analyzed.analysis,
        bankModelIds: analyzed.bankModelIds,
        passThreshold,
        totalOutputs: outputs.length,
      });
      const record = {
        id: randomUUID(),
        at: now(),
        channel: 'manual',
        engine: 'dubias',
        platform: 'manual',
        agent: null,
        account: 'manual',
        effort: String(input?.effort || ''),
        durationMs: null,
        bankBuiltAt: analyzed.builtAt,
        verdict,
        samples: outputs.map((o, idx) => {
          const cnt = dubias.parseNumbers(o.text).length;
          const min = minimumDubiasNumbers(o.expected_count);
          return {
            index: idx,
            state: cnt >= min ? 'complete' : 'failed',
            attempts: 1,
            parsedCount: cnt,
            expectedCount: o.expected_count,
            durationMs: null,
            error: cnt >= min ? null : 'insufficient_numbers',
          };
        }),
      };
      const history = await saveHistoryRecord(record);
      return { ok: true, record: history[0], history };
    } catch (err) {
      return { ok: false, error: clipText(err?.message || err || 'scoring_failed', 220) };
    }
  }

  async function updateBankHandler() {
    try {
      await dubias.ensureLoaded({
        forceRefresh: true,
        onStatus: (st) => postProgressThrottled(st, true),
      });
      const status = await dubias.getStatus();
      return { ok: true, dubias: status };
    } catch (err) {
      return { ok: false, error: clipText(err?.message || err || 'bank_update_failed', 220) };
    }
  }

  async function saveApiProfileHandler(input = {}) {
    const profile = {
      name: String(input?.name ?? '').trim().slice(0, 60),
      baseUrl: String(input?.baseUrl ?? '').trim().slice(0, 260),
      api: ['responses', 'chat_completions', 'messages', 'gemini'].includes(input?.api) ? input.api : 'responses',
      model: String(input?.model ?? '').trim().slice(0, 120),
      effort: String(input?.effort ?? '').trim().slice(0, 32),
    };
    if (profile.baseUrl) {
      const check = validateBaseUrl(profile.baseUrl);
      if (!check.ok) return { ok: false, error: check.error };
    }
    await writeStorage(STORAGE_KEYS.apiProfile, profile);

    let keySaved = false;
    let secretError = null;
    if (typeof input?.apiKey === 'string' && input.apiKey.trim()) {
      const res = await writeSecret(SECRET_KEYS.apiKey, input.apiKey.trim());
      keySaved = res.ok;
      if (!res.ok) secretError = res.error;
    }
    const existing = await readSecret(SECRET_KEYS.apiKey);
    return { ok: true, apiProfile: profile, hasApiKey: Boolean(existing), keySaved, secretError };
  }

  async function openTabHandler() {
    if (!has('editor.open')) return { ok: false, error: 'open_tab_unavailable' };
    context = (await call('workspace.readContext')) ?? context;
    const rows = await listWorkspaces();
    const activeWorkspace = findFocusedWorkspace(rows, context) || rows[0] || null;
    if (!activeWorkspace?.id) return { ok: false, error: 'open_tab_unavailable' };

    const wsPath = typeof activeWorkspace.path === 'string' ? activeWorkspace.path : '';
    if (wsPath) {
      for (const relPath of ['templates/probe.modelfp', '.orca/model-fingerprint.modelfp']) {
        try {
          await access(join(wsPath, relPath));
          const res = await orca.host.call('editor.open', { workspaceId: activeWorkspace.id, path: relPath });
          if (res?.opened !== false) return { ok: true, workspaceId: activeWorkspace.id, path: relPath };
        } catch {
          // try next candidate
        }
      }
    }

    try {
      const res = await orca.host.call('editor.open', { workspaceId: activeWorkspace.id, path: BUNDLED_TEMPLATE_PATH });
      if (res?.opened !== false) return { ok: true, workspaceId: activeWorkspace.id, path: BUNDLED_TEMPLATE_PATH };
    } catch {
      // fallback to workspace-local stub file
    }

    if (!wsPath) return { ok: false, error: 'open_tab_failed' };
    const fallbackRel = '.orca/model-fingerprint.modelfp';
    const fallbackAbs = join(wsPath, fallbackRel);
    try {
      await mkdir(dirname(fallbackAbs), { recursive: true });
      await writeFile(fallbackAbs, MODELFP_STUB_CONTENT, 'utf8');
      const res = await orca.host.call('editor.open', { workspaceId: activeWorkspace.id, path: fallbackRel });
      if (res?.opened !== false) return { ok: true, workspaceId: activeWorkspace.id, path: fallbackRel };
      return { ok: false, error: 'open_tab_failed' };
    } catch (err) {
      return { ok: false, error: clipText(err?.message || err || 'open_tab_failed', 160) };
    }
  }

  function scheduleNotify() {
    if (stopped || notifyTimer) return;
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      post('fp.changed', { at: now() });
    }, notifyMs);
    notifyTimer.unref?.();
  }

  const register = (fn) => {
    try {
      const disp = fn();
      if (disp?.dispose) disposables.push(disp);
    } catch (err) {
      log(`registration error: ${err?.message ?? err}`);
    }
  };

  register(() => orca.panels?.handle('fp.snapshot', (input) => {
    const next = chain.then(() => buildSnapshot(input));
    chain = next.catch((err) => log(`snapshot failed: ${err?.stack ?? err}`));
    return next;
  }));

  register(() => orca.panels?.handle('fp.run', (input) => runFingerprintHandler(input)));
  register(() => orca.panels?.handle('fp.runBatch', (input) => runBatchHandler(input)));
  register(() => orca.panels?.handle('fp.selectAccount', (input) => selectAccountHandler(input)));
  register(() => orca.panels?.handle('fp.openTab', () => openTabHandler()));

  register(() => orca.panels?.handle('fp.cancel', () => {
    if (!activeRun) return { ok: true, cancelled: false };
    activeRun.controller.abort('user_cancelled');
    return { ok: true, cancelled: true };
  }));

  register(() => orca.panels?.handle('fp.generateManual', (input) => generateManualHandler(input)));
  register(() => orca.panels?.handle('fp.pushPrompt', (input) => pushPromptHandler(input)));
  register(() => orca.panels?.handle('fp.scoreManual', (input) => scoreManualHandler(input)));
  register(() => orca.panels?.handle('fp.updateBank', () => updateBankHandler()));

  register(() => orca.panels?.handle('fp.clearHistory', async () => {
    historyCache = [];
    await writeStorage(STORAGE_KEYS.history, []);
    await updateStatusBar(null);
    return { ok: true, history: [] };
  }));

  register(() => orca.panels?.handle('fp.deleteHistoryItem', async (input) => {
    const id = String(input?.id ?? '');
    const prev = await readHistory();
    const next = prev.filter((r) => r.id !== id);
    historyCache = next;
    await writeStorage(STORAGE_KEYS.history, next);
    await updateStatusBar(next[0] || null);
    return { ok: true, history: next };
  }));

  register(() => orca.panels?.handle('fp.saveApiProfile', (input) => saveApiProfileHandler(input)));

  register(() => orca.panels?.handle('fp.clearApiKey', async () => {
    await deleteSecret(SECRET_KEYS.apiKey);
    return { ok: true, hasApiKey: false };
  }));

  register(() => orca.panels?.handle('fp.setSettings', async (input) => {
    const allowed = ['language', 'theme', 'defaultEngine', 'passThresholdPct', 'dubiasConcurrency', 'probeTimeoutSeconds'];
    if (input && typeof input === 'object') {
      for (const k of allowed) {
        if (Object.hasOwn(input, k) && has('settings.set')) {
          await call('settings.set', { key: k, value: input[k] });
        }
      }
      settings.at = -Infinity;
    }
    return { ok: true, settings: await readSettings(true) };
  }));

  register(() => orca.commands?.register('modelFingerprint.summary', async () => {
    const history = await readHistory();
    return formatDiagnosticSummary(history[0]);
  }));

  register(() => orca.commands?.register('modelFingerprint.openTab', () => openTabHandler()));

  register(() => orca.events?.on('agent.status.changed', () => scheduleNotify()));
  register(() => orca.events?.on('workspace.changed', (payload) => {
    context = payload?.context ?? null;
    workspacesCache.at = -Infinity;
    scheduleNotify();
  }));

  log('worker activated');

  return {
    buildSnapshot,
    runFingerprint: runFingerprintHandler,
    runBatch: runBatchHandler,
    selectAccount: selectAccountHandler,
    openTab: openTabHandler,
    generateManual: generateManualHandler,
    scoreManual: scoreManualHandler,
    pushPrompt: pushPromptHandler,
    updateBank: updateBankHandler,
    saveApiProfile: saveApiProfileHandler,
    async waitForIdle() {
      if (activeRun?.promise) await activeRun.promise;
    },
    async stop() {
      stopped = true;
      clearTimeout(notifyTimer);
      if (activeRun) {
        activeRun.controller.abort('worker_stopped');
        activeRun = null;
      }
      for (const d of disposables) {
        try {
          d.dispose();
        } catch {
          // ignore
        }
      }
      await chain;
    },
  };
}
