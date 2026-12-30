// Multica-style UI for orc-model-fingerprint (v0.7.0).
// Calm neutral chrome, floating rounded page card, monochrome CTA, collapsible provider groups,
// on-demand search/filter strip, hover selection/run actions, and Detection Methodology view.
import { esc, fmtDuration, fmtElapsedSeconds, fmtPct, fmtRelativeAge, fmtTime, formatPlanLabel } from './format.js';
import { fmtTemplate, resolveLang, tFor } from './i18n.js';
import {
  computeHistoryStats,
  filterHistoryForModel,
  filterHistoryRuns,
  filterModelEntries,
  renderInspectorActionCtaHtml,
  renderMethodologyHtml,
  renderMiniModelStripHtml,
  renderModelRowRightHtml,
  renderVerdictDetailBodyHtml,
} from './renderers.js';

const ICONS = {
  shield: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.8 13 4v4c0 3.2-2.2 5.3-5 6.3-2.8-1-5-3.1-5-6.3V4l5-2.2Z"/><path d="m6 8 1.4 1.4L10.3 6.5"/></svg>',
  grid: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>',
  search: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>',
  refresh: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.5L13 6"/><path d="M13 2.5V6H9.5"/></svg>',
  chevronDown: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>',
  chevronRight: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>',
  arrowLeft: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8H3"/><path d="m7 4-4 4 4 4"/></svg>',
  play: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5 3.5 12 8l-7 4.5v-9Z"/></svg>',
  stop: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5"/></svg>',
  close: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>',
  check: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-6.5"/></svg>',
  copy: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="7.5" height="8" rx="1.2"/><path d="M3.5 10.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v.5"/></svg>',
  clock: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.2 1.3"/></svg>',
  code: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5.5 5-3 3 3 3M10.5 5l3 3-3 3"/></svg>',
  file: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M4 2h5l3 3v9H4V2Z"/><path d="M9 2v3h3"/><path d="M6 8.5h4M6 11h2.5"/></svg>',
  sliders: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3 4.5h10M3 8h10M3 11.5h10"/><circle cx="6" cy="4.5" r="1.2" fill="currentColor"/><circle cx="10.5" cy="8" r="1.2" fill="currentColor"/><circle cx="7" cy="11.5" r="1.2" fill="currentColor"/></svg>',
  book: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.2A1.7 1.7 0 0 1 4.2 2H8v11.5H4.2a1.7 1.7 0 0 0-1.7 1V3.2Z"/><path d="M13.5 3.2A1.7 1.7 0 0 0 11.8 2H8v11.5h3.8a1.7 1.7 0 0 1 1.7 1V3.2Z"/></svg>',
  openTab: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.5h4v4"/><path d="M13.5 2.5 8 8"/><path d="M6.5 3.5H4a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5"/></svg>',
  trash: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M3 4.5h10M6.2 4.5V3.2h3.6v1.3M4.5 4.5l.6 8.3a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.3"/></svg>',
  statusPass: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.8"/><path d="m5.5 8.2 1.7 1.7 3.3-3.5"/></svg>',
  statusFail: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="5.8"/><path d="M8 5v3.4"/><circle cx="8" cy="10.8" r="0.7" fill="currentColor" stroke="none"/></svg>',
  statusWarn: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.4 13.7 12.6H2.3L8 2.4Z"/><path d="M8 6.4v2.8"/><circle cx="8" cy="10.8" r="0.6" fill="currentColor" stroke="none"/></svg>',
  statusNone: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.4 2.4" aria-hidden="true"><circle cx="8" cy="8" r="5.4"/></svg>',
  statusQueue: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 4.8v3.3l2.1 1.3"/></svg>',
  statusRun: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" class="mc-spin" aria-hidden="true"><circle cx="8" cy="8" r="5.5" opacity="0.22"/><path d="M8 2.5A5.5 5.5 0 0 1 13.5 8"/></svg>',
};

const orca = typeof window !== 'undefined' ? window.orca : null;

const state = {
  loading: true,
  snapshot: null,
  langSetting: 'auto',
  themeSetting: 'auto',
  orcaTheme: null,

  // Active view: all | codex | agy | claude | runs | api | manual | engine | method
  activeView: 'all',
  accountBySub: {},
  checkedKeys: new Set(),
  collapsedGroups: new Set(),
  searchOpen: false,
  filterQuery: '',
  statusFilter: 'all', // all | issue | pass | none
  inspectedKey: '', // starts closed in both Tab and Panel modes
  inspectedRunByKey: {},
  showOtherModels: false,
  openPopover: null, // null | 'scope' | 'acct:<subId>'

  // History view
  runsAgentFilter: 'all',
  runsStatusFilter: 'all',
  selectedRunId: null,

  // Settings & Tools
  engineOverride: 'auto',
  customEffort: '',
  concurrency: 1,
  apiName: '',
  apiBaseUrl: '',
  apiFormat: 'responses',
  apiModel: '',
  apiEffort: 'low',
  apiEngine: 'dubias',
  apiKeyDraft: '',
  manualEngine: 'traceone',
  manualPlatform: 'codex',
  manualExpectedModel: '',
  manualChallenges: [],
  manualReplies: ['', '', ''],
  lastToolRecordId: null,

  // Runtime state
  running: false,
  runningKey: '',
  updatingBank: false,
  progress: null,
  progressTimer: null,
  batch: null,
  notice: null,
  toast: null,
  toastTimer: null,
  formHydrated: false,
};

const appEl = document.getElementById('app');

const makeKey = (subId, modelId) => `${subId}::${modelId}`;
const parseKey = (key) => {
  const idx = String(key || '').indexOf('::');
  if (idx < 0) return { subId: '', modelId: '' };
  return { subId: key.slice(0, idx), modelId: key.slice(idx + 2) };
};

function currentLang() {
  return resolveLang(state.langSetting, navigator.language || 'en');
}

function isTabMode() {
  return document.body?.dataset?.mode === 'tab' || (typeof window !== 'undefined' && window.innerWidth >= 760);
}

function isMonitorView(v = state.activeView) {
  return v === 'all' || v === 'codex' || v === 'agy' || v === 'claude';
}

function applyTheme() {
  const mode = state.themeSetting;
  const root = document.documentElement;
  if (mode === 'light' || mode === 'dark') {
    root.dataset.theme = mode;
    root.classList.toggle('dark', mode === 'dark');
    root.classList.toggle('light', mode === 'light');
  } else if (state.orcaTheme === 'light' || state.orcaTheme === 'dark') {
    root.dataset.theme = state.orcaTheme;
    root.classList.toggle('dark', state.orcaTheme === 'dark');
    root.classList.toggle('light', state.orcaTheme === 'light');
  } else {
    delete root.dataset.theme;
    root.classList.remove('dark', 'light');
  }
}

async function req(name, input, timeoutMs = 30_000) {
  if (!orca?.plugin?.request) throw new Error('Orca plugin bridge unavailable.');
  return await orca.plugin.request(name, input, { timeoutMs });
}

function errorText(code, t) {
  const s = String(code || '');
  if (s === 'run_in_progress') return t.errRunInProgress;
  if (s === 'insecure_base_url') return t.errInsecureUrl;
  if (s === 'invalid_base_url') return t.errInvalidUrl;
  if (s === 'missing_model') return t.errMissingModel;
  if (s === 'no_active_terminal') return t.errNoTerminal;
  if (s === 'prompt_too_long') return t.errPromptTooLong;
  if (s.startsWith('bank_unavailable')) return `${t.errBankFailed}: ${s.replace(/^bank_unavailable:\s*/, '')}`;
  return `${t.errGeneric}: ${s}`;
}

function showNotice(type, text) {
  state.notice = { type, text };
  render();
}

function showToast(text) {
  state.toast = text;
  clearTimeout(state.toastTimer);
  render();
  state.toastTimer = setTimeout(() => {
    state.toast = null;
    render();
  }, 1500);
}

function subscriptions() {
  return Array.isArray(state.snapshot?.subscriptions) ? state.snapshot.subscriptions : [];
}

function subById(id) {
  return subscriptions().find((s) => s.id === id) || null;
}

function primaryModelsOf(sub) {
  if (!sub || !Array.isArray(sub.models)) return [];
  const prim = sub.models.filter((m) => m.primary);
  return prim.length > 0 ? prim : sub.models;
}

function otherModelsOf(sub) {
  if (!sub || !Array.isArray(sub.models)) return [];
  const prim = sub.models.filter((m) => m.primary);
  return prim.length > 0 ? sub.models.filter((m) => !m.primary) : [];
}

function modelObjOf(sub, modelId) {
  if (!sub || !Array.isArray(sub.models)) return null;
  return sub.models.find((m) => m.id === modelId) || null;
}

function effortsOfModel(modelObj) {
  return Array.isArray(modelObj?.efforts) && modelObj.efforts.length > 0 ? modelObj.efforts : [];
}

function effectiveEffortFor(modelObj) {
  const effs = effortsOfModel(modelObj);
  if (effs.length === 0) return '';
  if (state.customEffort && effs.includes(state.customEffort)) return state.customEffort;
  return effs.includes('low') ? 'low' : effs[0];
}

function activeAccountOf(sub, t) {
  if (!sub) return { id: '', email: t.notSignedIn, matchEmail: '', hasRealAccount: false };
  const accts = Array.isArray(sub.accounts) ? sub.accounts : [];
  const preferredId = state.accountBySub[sub.id] || sub.activeAccountId || '';
  const matched =
    accts.find((a) => a.id === preferredId) ||
    accts.find((a) => a.id === sub.activeAccountId) ||
    accts[0] ||
    null;
  if (matched) {
    const email = String(matched.email || matched.label || matched.id || '');
    return { id: matched.id, email: email || t.noAccounts, matchEmail: email, hasRealAccount: Boolean(email) };
  }
  const fallback = String(sub.activeAccountLabel || '');
  const ok = Boolean(sub.signedIn && sub.cliAvailable);
  return {
    id: '',
    email: fallback || (ok ? t.noAccounts : (!sub.cliAvailable ? t.cliMissingBadge : t.notSignedIn)),
    matchEmail: fallback,
    hasRealAccount: Boolean(fallback),
  };
}

function finiteNum(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function recordScoreText(v) {
  const n = finiteNum(v?.probability) ?? finiteNum(v?.support);
  return n !== null ? `${Math.round(n * 100)}%` : '—';
}

function verdictToSimple(st) {
  if (st === 'verified') return 'pass';
  if (st === 'downgraded' || st === 'mismatched') return 'fail';
  if (st === 'mixed' || st === 'inconclusive') return 'warn';
  return 'none';
}

function statusIconMeta(status) {
  if (status === 'running') return { cls: 'is-run', icon: ICONS.statusRun };
  if (status === 'queued') return { cls: 'is-queue', icon: ICONS.statusQueue };
  if (status === 'verified' || status === 'pass') return { cls: 'is-pass', icon: ICONS.statusPass };
  if (status === 'downgraded' || status === 'mismatched' || status === 'fail' || status === 'failed') {
    return { cls: 'is-fail', icon: ICONS.statusFail };
  }
  if (status === 'mixed' || status === 'inconclusive' || status === 'warn') return { cls: 'is-warn', icon: ICONS.statusWarn };
  return { cls: 'is-none', icon: ICONS.statusNone };
}

function providerDotClass(sub, t) {
  if (!sub || !sub.signedIn || !sub.cliAvailable) return 'idle';
  const { coreEntries } = buildEntriesForSub(sub, t);
  if (coreEntries.some((e) => e.latestStatus === 'fail')) return 'err';
  if (coreEntries.some((e) => e.latestStatus === 'warn')) return 'warn';
  if (coreEntries.some((e) => e.latestStatus === 'pass')) return 'ok';
  return 'idle';
}

function findActiveBatchItem(subId, modelId) {
  if (!state.batch || !state.batch.running || !Array.isArray(state.batch.items)) return null;
  const matches = state.batch.items.filter((it) => {
    if (it.model !== modelId) return false;
    return !it.agent || it.agent === subId;
  });
  if (matches.length === 0) return null;
  return (
    matches.find((it) => it.status === 'running') ||
    matches.find((it) => it.status === 'queued') ||
    matches[matches.length - 1]
  );
}

function batchStartedAt() {
  return state.batch?.startedAt || state.progress?.startedAt || 0;
}

function itemStartedAt(bItem) {
  return bItem?.startedAt || state.progress?.startedAt || state.batch?.startedAt || 0;
}

function modelRunningLabel(t) {
  if (state.batch?.running && state.batch.mode === 'all-efforts' && state.batch.total > 1) {
    return `${t.rowRunningShort} ${Math.min((state.batch.completed || 0) + 1, state.batch.total)}/${state.batch.total}`;
  }
  return t.rowRunningShort;
}

function buildEntriesForSub(sub, t) {
  if (!sub) return { coreEntries: [], otherEntries: [] };
  const history = Array.isArray(state.snapshot?.history) ? state.snapshot.history : [];
  const acct = activeAccountOf(sub, t);
  const ok = Boolean(sub.signedIn && sub.cliAvailable);
  const make = (m) => {
    const records = filterHistoryForModel(history, sub.id, acct.matchEmail, m.id);
    const latestRec = records[0] || null;
    const latestStatus = latestRec?.verdict ? verdictToSimple(latestRec.verdict.status) : 'none';
    return {
      key: makeKey(sub.id, m.id),
      subId: sub.id,
      subName: sub.name,
      sub,
      ok,
      acct,
      model: m,
      records,
      latestRec,
      latestStatus,
    };
  };
  return {
    coreEntries: primaryModelsOf(sub).map(make),
    otherEntries: otherModelsOf(sub).map(make),
  };
}

function buildEntriesForView(view, t) {
  const targetSubs = view === 'all' ? subscriptions() : [subById(view)].filter(Boolean);
  const coreEntries = [];
  const otherEntries = [];
  for (const sub of targetSubs) {
    const built = buildEntriesForSub(sub, t);
    coreEntries.push(...built.coreEntries);
    if (view !== 'all') otherEntries.push(...built.otherEntries);
  }
  return { coreEntries, otherEntries };
}

function findEntryByKey(key, t) {
  const { subId, modelId } = parseKey(key);
  const sub = subById(subId);
  if (!sub) return null;
  const m = modelObjOf(sub, modelId);
  if (!m) return null;
  const acct = activeAccountOf(sub, t);
  const history = Array.isArray(state.snapshot?.history) ? state.snapshot.history : [];
  const records = filterHistoryForModel(history, sub.id, acct.matchEmail, m.id);
  const latestRec = records[0] || null;
  return {
    key,
    subId: sub.id,
    subName: sub.name,
    sub,
    ok: Boolean(sub.signedIn && sub.cliAvailable),
    acct,
    model: m,
    records,
    latestRec,
    latestStatus: latestRec?.verdict ? verdictToSimple(latestRec.verdict.status) : 'none',
  };
}

function workspaceDefaultKey() {
  const dt = state.snapshot?.defaultTarget;
  if (!dt?.agent) return '';
  const sub = subById(dt.agent);
  if (!sub) return '';
  const m =
    (dt.requestedModel && modelObjOf(sub, dt.requestedModel)) ||
    (sub.workspaceModel && modelObjOf(sub, sub.workspaceModel)) ||
    primaryModelsOf(sub)[0] ||
    null;
  return m ? makeKey(sub.id, m.id) : '';
}

function hydrateFromSnapshot(snap) {
  if (!snap) return;
  state.langSetting = snap.settings?.language || 'auto';
  state.themeSetting = snap.settings?.theme || 'auto';
  applyTheme();

  if (snap.batch) state.batch = snap.batch;
  state.running = Boolean(snap.activeRun || snap.batch?.running);

  const subs = Array.isArray(snap.subscriptions) ? snap.subscriptions : [];
  for (const s of subs) {
    if (!state.accountBySub[s.id]) {
      state.accountBySub[s.id] = s.activeAccountId || s.accounts?.[0]?.id || '';
    }
  }

  if (!state.formHydrated) {
    state.engineOverride = snap.settings?.defaultEngine || 'auto';
    state.concurrency = snap.settings?.dubiasConcurrency || 1;
    const wsKey = workspaceDefaultKey();
    if (wsKey) {
      const { subId, modelId } = parseKey(wsKey);
      state.manualExpectedModel = modelId;
      state.manualPlatform = subId === 'agy' ? 'antigravity' : 'codex';
    } else if (subs[0]?.models?.[0]) {
      state.manualExpectedModel = subs[0].defaultModel || subs[0].models[0].id;
    }

    if (snap.apiProfile) {
      state.apiName = snap.apiProfile.name || '';
      state.apiBaseUrl = snap.apiProfile.baseUrl || '';
      state.apiFormat = snap.apiProfile.api || 'responses';
      state.apiModel = snap.apiProfile.model || state.manualExpectedModel || '';
      state.apiEffort = snap.apiProfile.effort || 'low';
    }
    state.formHydrated = true;
  } else {
    if (state.inspectedKey) {
      const { subId, modelId } = parseKey(state.inspectedKey);
      if (!modelObjOf(subById(subId), modelId)) state.inspectedKey = '';
    }
    for (const k of [...state.checkedKeys]) {
      const { subId, modelId } = parseKey(k);
      if (!modelObjOf(subById(subId), modelId)) state.checkedKeys.delete(k);
    }
  }
}

async function loadSnapshot(force = false) {
  try {
    const snap = await req('fp.snapshot', { force });
    state.snapshot = snap;
    state.loading = false;
    hydrateFromSnapshot(snap);
    if (state.running) startProgressTicker();
    render();
  } catch (err) {
    state.loading = false;
    showNotice('err', String(err?.message || err));
  }
}

function countPairsLocal(text) {
  const input = String(text || '').trim();
  if (!input) return 0;
  const fenced = input.startsWith('```') && input.endsWith('```');
  const plain = fenced ? (input.includes('\n') ? input.slice(input.indexOf('\n') + 1, -3).trim() : '') : input;
  try {
    const arr = JSON.parse(plain);
    if (!Array.isArray(arr)) return 0;
    return arr.filter((x) => Array.isArray(x) && x.length === 2 && Number.isSafeInteger(x[0]) && typeof x[1] === 'string' && x[1].trim()).length;
  } catch {
    return 0;
  }
}

function countIntegersLocal(text) {
  const runs = String(text || '').match(/(?<!\d)(?:35[0-5]|3[0-4]\d|[12]\d\d|[1-9]\d?)(?!\d)/g);
  return runs ? runs.length : 0;
}

function formatDiagnosticSummaryLocal(record) {
  if (!record?.verdict) return '';
  const v = record.verdict;
  const lines = [
    `Model Fingerprint (${record.engine} / ${record.channel})`,
    `Verdict: ${String(v.status).toUpperCase()} (${v.reasonCode})`,
    `Expected: ${v.expectedModel || '—'}${record.effort ? ` [effort=${record.effort}]` : ''}`,
    `Predicted: ${v.predictedName || v.predictedModel || '—'}`,
  ];
  if (v.probability !== null && v.probability !== undefined) {
    lines.push(`Probability: ${(v.probability * 100).toFixed(1)}% (threshold ${((v.threshold ?? 0.8) * 100).toFixed(0)}%)`);
  } else if (v.support !== null && v.support !== undefined) {
    lines.push(`Support: ${(v.support * 100).toFixed(1)}%${v.threshold !== null ? ` (threshold ${(v.threshold * 100).toFixed(0)}%)` : ''}`);
  }
  const thinking = (record.samples || []).reduce((sum, s) => sum + (Number(s?.usage?.thinkingTokens) || 0), 0);
  if (thinking > 0) lines.push(`Thinking tokens: ${thinking}`);
  return lines.join('\n');
}

function findRecordById(recordId) {
  if (!recordId) return null;
  const history = Array.isArray(state.snapshot?.history) ? state.snapshot.history : [];
  return history.find((r) => r.id === recordId) || null;
}

function viewLabelAndCount(view, t) {
  const subs = subscriptions();
  if (view === 'all') return [t.navAllSubs, subs.reduce((s, x) => s + primaryModelsOf(x).length, 0)];
  if (view === 'runs') return [t.navHistory, Array.isArray(state.snapshot?.history) ? state.snapshot.history.length : 0];
  if (view === 'api') return [t.navApi, null];
  if (view === 'manual') return [t.navManual, null];
  if (view === 'engine') return [t.navEngine, null];
  if (view === 'method') return [t.navMethod, null];
  const sub = subById(view);
  return [sub?.name || view, sub ? primaryModelsOf(sub).length : 0];
}

function currentRunningLabel(t) {
  const batch = state.batch?.running ? state.batch : null;
  const total = Math.max(1, batch?.total || 1);
  const done = Math.min(batch?.completed || 0, total);
  const curItem = batch?.items?.find((it) => it.status === 'running') || batch?.items?.[batch.currentIndex || 0];
  const curLabel = curItem?.modelLabel || curItem?.model || parseKey(state.runningKey).modelId || '…';
  const phase = state.progress?.phase;
  const phaseMap = {
    loading_bank: t.phaseLoadingBank,
    downloading_bank: t.phaseDownloadingBank,
    updating_bank: t.phaseUpdatingBank,
  };
  if (phaseMap[phase]) return phaseMap[phase];
  if (total > 1) return fmtTemplate(t.runningBatchModel, { done, total, model: curLabel });
  return fmtTemplate(t.runningSingleModel, { model: curLabel });
}

function currentElapsedText() {
  const startedAt = state.progress?.startedAt || state.batch?.startedAt || 0;
  return startedAt ? `${(Math.max(0, Date.now() - startedAt) / 1000).toFixed(1)}s` : '0.0s';
}

function renderSidebar(t) {
  const subs = subscriptions();
  const historyCount = Array.isArray(state.snapshot?.history) ? state.snapshot.history.length : 0;
  const totalCore = subs.reduce((sum, s) => sum + primaryModelsOf(s).length, 0);
  const hasOverrides = Boolean(state.customEffort) || state.engineOverride !== 'auto';
  const wsName = state.snapshot?.workspace?.name || t.noWorkspace;
  const wsFull = state.snapshot?.workspace
    ? `${state.snapshot.workspace.name}${state.snapshot.workspace.branch ? ` · ${state.snapshot.workspace.branch}` : ''}`
    : t.noWorkspace;

  return `
    <aside class="mc-sidebar" aria-label="${esc(t.appTitle)}">
      <div class="mc-ws">
        <span class="mc-ws-mark">${ICONS.shield}</span>
        <div class="mc-ws-meta">
          <div class="mc-ws-title">${esc(t.appTitle)}</div>
          <div class="mc-ws-sub" title="${esc(wsFull)}">${esc(wsName)}</div>
        </div>
      </div>

      <div class="mc-nav-label">${esc(t.navGroupViews)}</div>
      <div class="mc-nav-group">
        <button type="button" class="mc-nav-item" data-action="nav-view" data-view="all" data-active="${state.activeView === 'all'}">
          <span class="mc-nav-ic">${ICONS.grid}</span>
          <span class="mc-nav-item-text">${esc(t.navAllSubs)}</span>
          <span class="mc-nav-count">${totalCore}</span>
        </button>
        ${subs.map((s) => `
          <button type="button" class="mc-nav-item" data-action="nav-view" data-view="${esc(s.id)}" data-active="${state.activeView === s.id}">
            <span class="mc-health-dot ${providerDotClass(s, t)}"></span>
            <span class="mc-nav-item-text">${esc(s.name)}</span>
            <span class="mc-nav-count">${primaryModelsOf(s).length}</span>
          </button>
        `).join('')}
      </div>

      <div class="mc-nav-divider"></div>
      <div class="mc-nav-label">${esc(t.navGroupTools)}</div>
      <div class="mc-nav-group">
        <button type="button" class="mc-nav-item" data-action="nav-view" data-view="runs" data-active="${state.activeView === 'runs'}">
          <span class="mc-nav-ic">${ICONS.clock}</span>
          <span class="mc-nav-item-text">${esc(t.navHistory)}</span>
          <span class="mc-nav-count">${historyCount}</span>
        </button>
        <button type="button" class="mc-nav-item" data-action="nav-view" data-view="api" data-active="${state.activeView === 'api'}">
          <span class="mc-nav-ic">${ICONS.code}</span>
          <span class="mc-nav-item-text">${esc(t.navApi)}</span>
        </button>
        <button type="button" class="mc-nav-item" data-action="nav-view" data-view="manual" data-active="${state.activeView === 'manual'}">
          <span class="mc-nav-ic">${ICONS.file}</span>
          <span class="mc-nav-item-text">${esc(t.navManual)}</span>
        </button>
        <button type="button" class="mc-nav-item" data-action="nav-view" data-view="engine" data-active="${state.activeView === 'engine'}">
          <span class="mc-nav-ic">${ICONS.sliders}</span>
          <span class="mc-nav-item-text">${esc(t.navEngine)}</span>
          ${hasOverrides ? '<span class="mc-ov-dot" aria-hidden="true"></span>' : ''}
        </button>
        <button type="button" class="mc-nav-item" data-action="nav-view" data-view="method" data-active="${state.activeView === 'method'}">
          <span class="mc-nav-ic">${ICONS.book}</span>
          <span class="mc-nav-item-text">${esc(t.navMethod)}</span>
        </button>
      </div>

      <div class="mc-sidebar-foot">
        <div class="mc-sidebar-foot-row">
          <button type="button" class="mc-btn mc-btn-ghost mc-btn-xs" data-action="toggle-lang" title="${esc(t.langSwitchTip)}">${esc(t.langToggle)}</button>
          <button type="button" class="mc-btn mc-btn-ghost mc-btn-xs" data-action="refresh" title="${esc(t.refreshTip)}">${ICONS.refresh}<span>${esc(t.refresh)}</span></button>
        </div>
        <div class="mc-sidebar-foot-meta">
          <span class="mc-health-dot ok"></span>
          <span>${esc(t.footerManualOnly)}</span>
        </div>
      </div>
    </aside>
  `;
}

function renderScopePopover(t) {
  const subs = subscriptions();
  const historyCount = Array.isArray(state.snapshot?.history) ? state.snapshot.history.length : 0;
  const totalCore = subs.reduce((sum, s) => sum + primaryModelsOf(s).length, 0);
  const item = (view, label, iconHtml, dotCls, count) => `
    <button type="button" class="mc-pop-item" data-action="nav-view" data-view="${esc(view)}" role="menuitem">
      ${dotCls ? `<span class="mc-health-dot ${dotCls}"></span>` : `<span class="mc-nav-ic">${iconHtml}</span>`}
      <span class="mc-pop-item-main"><span>${esc(label)}</span></span>
      ${count !== null ? `<span class="mc-nav-count">${count}</span>` : ''}
      <span class="mc-pop-check">${state.activeView === view ? ICONS.check : ''}</span>
    </button>
  `;
  return `
    <div class="mc-popover" role="menu">
      <div class="mc-popover-label">${esc(t.navGroupViews)}</div>
      ${item('all', t.navAllSubs, ICONS.grid, '', totalCore)}
      ${subs.map((s) => item(s.id, s.name, '', providerDotClass(s, t), primaryModelsOf(s).length)).join('')}
      <div class="mc-popover-sep"></div>
      <div class="mc-popover-label">${esc(t.navGroupTools)}</div>
      ${item('runs', t.navHistory, ICONS.clock, '', historyCount)}
      ${item('api', t.navApi, ICONS.code, '', null)}
      ${item('manual', t.navManual, ICONS.file, '', null)}
      ${item('engine', t.navEngine, ICONS.sliders, '', null)}
      ${item('method', t.navMethod, ICONS.book, '', null)}
      <div class="mc-popover-sep"></div>
      <button type="button" class="mc-pop-item" data-action="open-tab" role="menuitem">
        <span class="mc-nav-ic">${ICONS.openTab}</span>
        <span class="mc-pop-item-main"><span>${esc(t.openInTab)}</span></span>
      </button>
      <div class="mc-popover-sep"></div>
      <div class="mc-pop-foot">
        <button type="button" class="mc-btn mc-btn-ghost mc-btn-xs" data-action="toggle-lang">${esc(t.langToggle)}</button>
        <button type="button" class="mc-btn mc-btn-ghost mc-btn-xs" data-action="refresh">${ICONS.refresh}<span>${esc(t.refresh)}</span></button>
      </div>
    </div>
  `;
}

function renderPageHeader(t) {
  const isMon = isMonitorView();
  const [title, count] = viewLabelAndCount(state.activeView, t);
  const { coreEntries } = isMon ? buildEntriesForView(state.activeView, t) : { coreEntries: [] };
  const testedCount = coreEntries.filter((e) => e.latestStatus !== 'none').length;
  const failCount = coreEntries.filter((e) => e.latestStatus === 'fail').length;
  const checkedCount = state.checkedKeys.size;
  const hasRunnable = coreEntries.some((e) => e.ok);

  const leftTitle = !isTabMode()
    ? `<div class="mc-scope-wrap">
         <button type="button" class="mc-scope-btn" data-action="toggle-popover" data-val="scope" aria-expanded="${state.openPopover === 'scope'}">
           <span>${esc(title)}</span>
           ${count !== null ? `<span class="mc-scope-count">${count}</span>` : ''}
           ${ICONS.chevronDown}
         </button>
         ${state.openPopover === 'scope' ? renderScopePopover(t) : ''}
       </div>`
    : `<span class="mc-page-title">${esc(title)}</span>
       ${isMon ? `<span class="mc-hdr-ratio">${esc(fmtTemplate(t.testedRatio, { tested: testedCount, total: coreEntries.length }))}</span>` : ''}
       ${state.activeView === 'runs' && count !== null ? `<span class="mc-hdr-ratio">${count}</span>` : ''}`;

  const anomalyPill = isMon && failCount > 0 && !state.running
    ? `<button type="button" class="mc-anomaly-pill" data-action="focus-issues">${esc(fmtTemplate(t.anomalyPill, { count: failCount }))}</button>`
    : '';

  const runPill = isTabMode() && (state.running || state.updatingBank)
    ? `<span class="mc-run-pill"><span class="spin-ic">${ICONS.statusRun}</span><span>${esc(currentRunningLabel(t))}</span><span class="progress-time" data-started-at="${esc(String(batchStartedAt() || ''))}">${esc(currentElapsedText())}</span></span>`
    : '';

  const openTabBtn = !isTabMode()
    ? `<button type="button" class="mc-btn mc-btn-ghost mc-btn-icon" data-action="open-tab" title="${esc(t.openInTab)}" aria-label="${esc(t.openInTab)}">${ICONS.openTab}</button>`
    : '';

  let rightActions = '';
  if (isMon) {
    const searchBtn = `<button type="button" class="mc-btn mc-btn-ghost mc-btn-icon" data-action="toggle-search" aria-pressed="${state.searchOpen}" title="${esc(t.searchToggleTip)}" aria-label="${esc(t.searchToggleTip)}">${ICONS.search}</button>`;
    const refreshBtn = isTabMode()
      ? `<button type="button" class="mc-btn mc-btn-ghost mc-btn-icon" data-action="refresh" title="${esc(t.refreshTip)}" aria-label="${esc(t.refresh)}">${ICONS.refresh}</button>`
      : '';

    if (state.running) {
      rightActions = `${searchBtn}${refreshBtn}${openTabBtn}<button type="button" class="mc-btn mc-btn-secondary" data-action="cancel-run">${ICONS.stop}<span>${esc(t.stopRun)}</span></button>`;
    } else if (checkedCount > 0) {
      rightActions = `${searchBtn}${openTabBtn}<button type="button" class="mc-btn mc-btn-ghost" data-action="clear-checks">${esc(t.clearSelection)}</button><button type="button" class="mc-btn mc-btn-primary" data-action="run-checked">${esc(fmtTemplate(t.runSelectedCompact, { count: checkedCount }))}</button>`;
    } else {
      rightActions = `${searchBtn}${refreshBtn}${openTabBtn}<button type="button" class="mc-btn mc-btn-primary" data-action="run-all-visible"${!hasRunnable ? ' disabled' : ''}>${esc(t.runAllCompact)}</button>`;
    }
  } else if (state.activeView === 'runs' && (state.snapshot?.history?.length || 0) > 0) {
    rightActions = `${openTabBtn}<button type="button" class="mc-btn mc-btn-secondary mc-btn-xs" data-action="clear-history">${esc(t.clearHistory)}</button>`;
  } else {
    rightActions = openTabBtn;
  }

  return `
    <header class="mc-page-header">
      <div class="mc-hdr-left">${leftTitle}${anomalyPill}${runPill}</div>
      <div class="mc-hdr-right">${rightActions}</div>
    </header>
  `;
}

function renderPanelProgressBar(t) {
  if (isTabMode() || (!state.running && !state.updatingBank)) return '';
  return `
    <div class="mc-panel-progress" role="status" aria-live="polite">
      <span class="spin-ic">${ICONS.statusRun}</span>
      <span class="mc-panel-progress-txt">${esc(currentRunningLabel(t))}</span>
      <span class="progress-time" data-started-at="${esc(String(batchStartedAt() || ''))}">${esc(currentElapsedText())}</span>
    </div>
  `;
}

function renderOverrideStrip(t) {
  if (!state.customEffort && state.engineOverride === 'auto') return '';
  const curEntry = state.inspectedKey ? findEntryByKey(state.inspectedKey, t) : null;
  const effs = effortsOfModel(curEntry?.model);
  const choices = effs.length > 0 ? effs : ['low', 'medium', 'high', 'xhigh', 'max'];
  return `
    <div class="mc-notice-bar is-attention">
      ${state.customEffort ? `
        <span class="ov-chip">
          <span>${esc(t.effortOv)}</span>
          <select id="inline-effort"${state.running ? ' disabled' : ''}>
            ${choices.map((e) => `<option value="${esc(e)}"${state.customEffort === e ? ' selected' : ''}>${esc(e)}</option>`).join('')}
          </select>
          <button type="button" class="ov-clear" data-action="clear-effort" title="${esc(t.resetEffortTip)}"${state.running ? ' disabled' : ''}>×</button>
        </span>
      ` : ''}
      ${state.engineOverride !== 'auto' ? `
        <span class="ov-chip">
          <span>${esc(t.engineOv)}: <strong class="mono">${esc(state.engineOverride)}</strong></span>
          <button type="button" class="ov-clear" data-action="clear-engine" title="${esc(t.resetEngineTip)}"${state.running ? ' disabled' : ''}>×</button>
        </span>
      ` : ''}
    </div>
  `;
}

function renderFilterStrip(t) {
  if (!isMonitorView() || !state.searchOpen) return '';
  const { coreEntries } = buildEntriesForView(state.activeView, t);
  const counts = {
    all: coreEntries.length,
    issue: coreEntries.filter((e) => e.latestStatus === 'fail' || e.latestStatus === 'warn').length,
    pass: coreEntries.filter((e) => e.latestStatus === 'pass').length,
    none: coreEntries.filter((e) => e.latestStatus === 'none').length,
  };
  const chips = [
    ['all', `${t.filterTokenAll} ${counts.all}`],
    ['issue', `${t.filterTokenIssue} ${counts.issue}`],
    ['pass', `${t.filterTokenPass} ${counts.pass}`],
    ['none', `${t.filterTokenUntested} ${counts.none}`],
  ];
  return `
    <div class="mc-filter-strip">
      <div class="mc-search-box">
        <span class="search-ic">${ICONS.search}</span>
        <input id="model-filter-input" class="mc-search-input" type="text" value="${esc(state.filterQuery)}" placeholder="${esc(t.filterPlaceholder)}" autocomplete="off" />
        ${state.filterQuery ? `<button type="button" class="mc-search-clear" data-action="clear-filter" aria-label="${esc(t.clearFilterBtn)}">×</button>` : ''}
      </div>
      <div class="mc-filter-chips" role="group">
        ${chips.map(([val, lbl]) => `<button type="button" class="mc-chip" data-action="set-status-filter" data-val="${esc(val)}" aria-pressed="${state.statusFilter === val}">${esc(lbl)}</button>`).join('')}
      </div>
    </div>
  `;
}

function renderAccountPopover(sub, t) {
  const acct = activeAccountOf(sub, t);
  const ok = Boolean(sub.signedIn && sub.cliAvailable);
  const planTxt = formatPlanLabel(sub.plan);
  const accts = Array.isArray(sub.accounts) && sub.accounts.length > 0
    ? sub.accounts
    : [{ id: '', email: acct.email }];
  return `
    <div class="mc-popover" role="listbox">
      <div class="mc-popover-label">${esc(t.switchAccountTitle)}</div>
      ${accts.map((a) => {
        const email = String(a.email || a.label || a.id || t.noAccounts);
        const isAct = a.id === acct.id || (!a.id && !acct.id);
        return `
          <button type="button" class="mc-pop-item" role="option" aria-selected="${isAct}" data-action="pick-account" data-sub="${esc(sub.id)}" data-acct="${esc(a.id || '')}"${state.running ? ' disabled' : ''}>
            <span class="mc-health-dot ${ok ? 'ok' : 'idle'}"></span>
            <span class="mc-pop-item-main">
              <span>${esc(email)}</span>
              ${planTxt ? `<span class="mc-pop-item-sub">${esc(planTxt)}</span>` : ''}
            </span>
            <span class="mc-pop-check">${isAct ? ICONS.check : ''}</span>
          </button>
        `;
      }).join('')}
    </div>
  `;
}

function renderModelRow(e, t) {
  const bItem = findActiveBatchItem(e.subId, e.model.id);
  const isRun = bItem?.status === 'running' || (state.running && state.runningKey === e.key);
  const isQueued = !isRun && bItem?.status === 'queued';
  const runStart = itemStartedAt(bItem);
  const isChecked = state.checkedKeys.has(e.key);
  const isSelected = state.inspectedKey === e.key;
  const isWs = Boolean(e.sub.workspaceModel && e.model.id === e.sub.workspaceModel);

  let stKey = e.latestStatus;
  let metricText = '—';
  let metricCls = ' is-empty';
  let diffHtml = '';

  if (isRun) {
    stKey = 'running';
  } else if (isQueued) {
    stKey = 'queued';
  } else if (bItem?.status === 'failed') {
    stKey = 'failed';
    metricText = t.batchFailed;
    metricCls = ' is-err';
  } else if (bItem?.status === 'done' && bItem.verdictStatus && (!e.latestRec || e.latestRec.id !== bItem.recordId)) {
    stKey = bItem.verdictStatus;
    const scoreVal = finiteNum(bItem.probability) ?? finiteNum(bItem.support);
    metricText = scoreVal !== null ? `${Math.round(scoreVal * 100)}%` : '—';
    metricCls = bItem.verdictStatus === 'downgraded' || bItem.verdictStatus === 'mismatched'
      ? ' is-err'
      : (bItem.verdictStatus === 'mixed' || bItem.verdictStatus === 'inconclusive')
        ? ' is-warn'
        : '';
    if ((bItem.verdictStatus === 'downgraded' || bItem.verdictStatus === 'mismatched') && bItem.predictedName) {
      diffHtml = `<span class="mc-row-diff">→ ${esc(bItem.predictedName)}</span>`;
    } else if ((bItem.verdictStatus === 'mixed' || bItem.verdictStatus === 'inconclusive') && bItem.predictedName) {
      diffHtml = `<span class="mc-row-diff warn">≈ ${esc(bItem.predictedName)}</span>`;
    }
  } else if (e.latestRec?.verdict) {
    const v = e.latestRec.verdict;
    stKey = v.status;
    const scoreTxt = recordScoreText(v);
    const ageTxt = fmtRelativeAge(e.latestRec.at);
    metricText = ageTxt ? `${scoreTxt} · ${ageTxt}` : scoreTxt;
    metricCls = v.status === 'downgraded' || v.status === 'mismatched'
      ? ' is-err'
      : (v.status === 'mixed' || v.status === 'inconclusive')
        ? ' is-warn'
        : '';

    const pred = v.predictedName || v.predictedModel || '';
    if ((v.status === 'downgraded' || v.status === 'mismatched') && pred) {
      diffHtml = `<span class="mc-row-diff">→ ${esc(pred)}</span>`;
    } else if ((v.status === 'mixed' || v.status === 'inconclusive') && pred) {
      diffHtml = `<span class="mc-row-diff warn">≈ ${esc(pred)}</span>`;
    }
  }

  const ic = statusIconMeta(stKey);
  const rowState = isRun ? 'running' : isQueued ? 'queued' : 'idle';
  const runningLabel = modelRunningLabel(t);
  return `
    <div class="mc-row" data-mc="issue-row" data-selected="${isSelected}" data-running="${isRun}" data-queued="${isQueued}" data-action="inspect-entry" data-key="${esc(e.key)}" role="row" tabindex="0">
      <span class="mc-row-lead">
        <button type="button" class="mc-row-check" data-action="toggle-check" data-key="${esc(e.key)}" aria-checked="${isChecked}" aria-label="${esc(e.model.label || e.model.id)}"${state.running ? ' disabled' : ''}>
          ${isChecked ? ICONS.check : ''}
        </button>
        <span class="mc-row-glyph st-ic ${ic.cls}">${ic.icon}</span>
      </span>
      <span class="mc-row-main">
        <span class="mc-row-name">${esc(e.model.label || e.model.id)}</span>
        ${isWs ? `<span class="mc-tag-quiet">${esc(t.badgeWs)}</span>` : ''}
        ${e.model.isOrchestrator ? `<span class="mc-tag-quiet is-warn">${esc(t.badgeOrch)}</span>` : ''}
        ${diffHtml}
      </span>
      <span class="mc-row-right">
        ${renderModelRowRightHtml({
          state: rowState,
          runningLabel,
          startedAt: runStart,
          metricText,
          metricCls,
          entryKey: e.key,
          disabled: state.running || !e.ok,
          icons: ICONS,
          t,
        })}
      </span>
    </div>
  `;
}

function renderMonitorList(t) {
  const targetSubs = state.activeView === 'all' ? subscriptions() : [subById(state.activeView)].filter(Boolean);
  const hasFilter = Boolean(state.filterQuery.trim()) || state.statusFilter !== 'all';
  const hasChecksCls = state.checkedKeys.size > 0 ? ' mc-has-checks' : '';
  let renderedTotal = 0;

  const groupsHtml = targetSubs.map((sub) => {
    const built = buildEntriesForSub(sub, t);
    const filteredCore = filterModelEntries(built.coreEntries, { query: state.filterQuery, status: state.statusFilter });
    const filteredOther = state.activeView !== 'all'
      ? filterModelEntries(built.otherEntries, { query: state.filterQuery, status: state.statusFilter })
      : [];
    if (filteredCore.length === 0 && filteredOther.length === 0) return '';
    renderedTotal += filteredCore.length + filteredOther.length;

    const acct = activeAccountOf(sub, t);
    const ok = Boolean(sub.signedIn && sub.cliAvailable);
    const planTxt = formatPlanLabel(sub.plan);
    const statusBadge = !sub.cliAvailable ? t.cliMissingBadge : !sub.signedIn ? t.signedOutBadge : planTxt;
    const acctLabel = statusBadge && acct.hasRealAccount ? `${acct.email} · ${statusBadge}` : acct.email;
    const multiAcct = Array.isArray(sub.accounts) && sub.accounts.length > 1;
    const collapsed = state.collapsedGroups.has(sub.id);
    const popKey = `acct:${sub.id}`;

    return `
      <section class="mc-group${collapsed ? ' is-collapsed' : ''}">
        <div class="mc-group-header" data-mc="issue-group-header">
          <button type="button" class="mc-group-toggle" data-action="toggle-group" data-sub="${esc(sub.id)}">
            ${ICONS.chevronDown}
            <span>${esc(sub.name)}</span>
          </button>
          <span class="mc-group-count">${filteredCore.length}</span>
          <div class="mc-acct-wrap">
            <button type="button" class="mc-acct-btn${ok ? '' : ' is-warn'}" data-action="toggle-popover" data-val="${esc(popKey)}" aria-expanded="${state.openPopover === popKey}" title="${esc(acct.email)}"${state.running ? ' disabled' : ''}>
              <span>${esc(acctLabel)}</span>
              ${multiAcct ? ICONS.chevronDown : ''}
            </button>
            ${state.openPopover === popKey ? renderAccountPopover(sub, t) : ''}
          </div>
          <span class="mc-group-spacer"></span>
          <button type="button" class="mc-group-run" data-action="run-group" data-sub="${esc(sub.id)}"${state.running || !ok ? ' disabled' : ''}>
            ${ICONS.play}<span>${esc(t.runGroupBtn)}</span>
          </button>
        </div>
        ${collapsed ? '' : `
          <div class="mc-rows">
            ${filteredCore.map((e) => renderModelRow(e, t)).join('')}
            ${filteredOther.length > 0 ? `
              <button type="button" class="other-row-btn" data-action="toggle-other" aria-expanded="${state.showOtherModels}">
                <span class="other-chev${state.showOtherModels ? ' is-open' : ''}">${ICONS.chevronRight}</span>
                <span>${esc(t.otherGroup)} (${filteredOther.length})</span>
              </button>
              ${state.showOtherModels ? filteredOther.map((e) => renderModelRow(e, t)).join('') : ''}
            ` : ''}
          </div>
        `}
      </section>
    `;
  }).join('');

  if (renderedTotal === 0) {
    return `
      <div class="mc-list-scroll">
        <div class="mc-empty">
          <div>${esc(hasFilter ? t.noMatchingModels : t.noModels)}</div>
          ${hasFilter ? `<button type="button" class="btn-link" data-action="clear-filter">${esc(t.clearFilterBtn)}</button>` : ''}
        </div>
      </div>
    `;
  }

  const runningCls = state.running ? ' mc-is-running' : '';
  return `<div class="mc-list-scroll${hasChecksCls}${runningCls}">${groupsHtml}</div>`;
}

function renderEffortMatrixHtml(batch, modelId, selectedRecId, t) {
  if (!batch || batch.mode !== 'all-efforts' || !Array.isArray(batch.items)) return '';
  const items = batch.items.filter((it) => it.model === modelId);
  if (items.length === 0) return '';
  const stateTxt = batch.running
    ? fmtTemplate(t.batchRunning, { done: batch.completed, total: batch.total })
    : batch.cancelled
      ? fmtTemplate(t.batchCancelled, { done: batch.completed, total: batch.total })
      : fmtTemplate(t.batchDone, { done: batch.completed, total: batch.total });

  return `
    <div class="effort-box">
      <div class="effort-head">
        <span>${esc(t.effortMatrixTitle)}</span>
        <span class="mc-meta-pill">${esc(stateTxt)}</span>
      </div>
      ${items.map((it) => {
        const ic = statusIconMeta(it.status === 'done' ? it.verdictStatus : it.status);
        const isSel = selectedRecId && it.recordId === selectedRecId;
        const scoreVal = finiteNum(it.probability) ?? finiteNum(it.support);
        const scoreTxt = scoreVal !== null ? fmtPct(scoreVal, 0) : (it.status === 'running' ? '…' : '—');
        const predTxt = it.predictedName || (it.status === 'running' ? t.rowRunning : it.status === 'failed' ? t.batchFailed : t.batchQueued);
        const attr = it.recordId ? ` data-action="inspect-model-run" data-record-id="${esc(it.recordId)}" role="button" tabindex="0"` : '';
        const metaHtml = it.status === 'running'
          ? `<span class="effort-meta mono mc-live-time" data-started-at="${esc(String(it.startedAt || batch.startedAt || ''))}">${esc(fmtElapsedSeconds(it.startedAt || batch.startedAt))}</span>`
          : it.durationMs
            ? `<span class="effort-meta mono">${esc(fmtDuration(it.durationMs))}</span>`
            : '';
        return `
          <div class="effort-row${isSel ? ' is-selected' : ''}${it.recordId ? ' is-clickable' : ''}"${attr}>
            <span class="st-ic ${ic.cls}">${ic.icon}</span>
            <span class="effort-pill">${esc(it.effort || '—')}</span>
            <span class="effort-pred">→ ${esc(predTxt)}</span>
            <span class="effort-score mono">${esc(scoreTxt)}</span>
            ${metaHtml}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderModelInspector(entry, t, lang) {
  if (!entry) return '';
  const effs = effortsOfModel(entry.model);
  const pinnedRecId = state.inspectedRunByKey[entry.key] || null;
  const shownRec = (pinnedRecId && entry.records.find((r) => r.id === pinnedRecId)) || entry.records[0] || null;
  const bItem = findActiveBatchItem(entry.subId, entry.model.id);
  const isRun = bItem?.status === 'running' || (state.running && state.runningKey === entry.key);
  const isQueued = !isRun && bItem?.status === 'queued';
  const runStart = itemStartedAt(bItem);
  const runningLabel = modelRunningLabel(t);
  const effortMatrixHtml = renderEffortMatrixHtml(state.batch, entry.model.id, shownRec?.id || null, t);
  const planTxt = formatPlanLabel(entry.sub.plan);
  const subMeta = [entry.subName, entry.acct.hasRealAccount ? entry.acct.email : '', planTxt].filter(Boolean).join(' · ');

  const headLeft = !isTabMode()
    ? `<button type="button" class="mc-btn mc-btn-ghost mc-btn-xs" data-action="close-inspector" style="margin-bottom:6px;padding-left:2px;">${ICONS.arrowLeft}<span>${esc(t.backToList)}</span></button>
       <div class="mc-insp-title">${esc(entry.model.label || entry.model.id)}</div>
       <div class="mc-insp-sub" title="${esc(subMeta)}">${esc(subMeta)}</div>`
    : `<div class="mc-insp-title">${esc(entry.model.label || entry.model.id)}</div>
       <div class="mc-insp-sub" title="${esc(subMeta)}">${esc(subMeta)}</div>`;

  const bodyHtml = !shownRec && !isRun && !isQueued && !effortMatrixHtml
    ? `<div class="blankslate">
         <div class="blankslate-ic">${ICONS.statusNone}</div>
         <div class="blankslate-title">${esc(fmtTemplate(t.inspectorEmptyTitle, { name: entry.model.label || entry.model.id }))}</div>
         <div class="blankslate-hint">${esc(t.inspectorEmptyHint)}</div>
       </div>`
    : `${isRun ? `<div class="mc-insp-running" role="status" aria-live="polite"><span class="spin-ic">${ICONS.statusRun}</span><span>${esc(t.inspectorRunningTitle)}</span><span class="progress-time mc-live-time" data-started-at="${esc(String(runStart || ''))}">${esc(fmtElapsedSeconds(runStart))}</span></div>` : ''}
       ${isQueued ? `<div class="mc-insp-queued">${ICONS.statusQueue}<span>${esc(t.rowQueued)}</span></div>` : ''}
       ${effortMatrixHtml}
       ${entry.records.length > 0 ? renderMiniModelStripHtml(entry.records, shownRec?.id || null, t, lang) : ''}
       ${entry.model.isOrchestrator ? `<div class="subtle-note">${esc(t.orchestratorNote)}</div>` : ''}
       ${shownRec ? renderVerdictDetailBodyHtml(shownRec, t, { lang }) : ''}`;

  const ctaState = isRun ? 'running' : isQueued ? 'queued' : 'idle';
  return `
    <aside class="mc-inspector" aria-label="${esc(entry.model.label || entry.model.id)}">
      <div class="mc-insp-head">
        <div class="mc-insp-title-wrap">${headLeft}</div>
        ${isTabMode() ? `<button type="button" class="mc-btn mc-btn-ghost mc-btn-icon mc-btn-xs" data-action="close-inspector" title="${esc(t.closePanelTip)}" aria-label="${esc(t.closePanelTip)}">${ICONS.close}</button>` : ''}
      </div>
      <div class="mc-inspector-body">
        <div class="mc-insp-actions">
          ${renderInspectorActionCtaHtml({
            state: ctaState,
            runningLabel,
            startedAt: runStart,
            entryKey: entry.key,
            disabled: state.running || !entry.ok,
            icons: ICONS,
            t,
          })}
          ${effs.length >= 2
            ? `<button type="button" class="mc-btn mc-btn-secondary" data-action="run-efforts" data-key="${esc(entry.key)}"${state.running || !entry.ok ? ' disabled' : ''}>${esc(fmtTemplate(t.inspectorEffortsBtn, { count: effs.length }))}</button>`
            : ''}
          ${shownRec ? `<button type="button" class="mc-btn mc-btn-ghost mc-btn-icon" data-action="copy-summary" data-record-id="${esc(shownRec.id)}" title="${esc(t.copySummary)}" aria-label="${esc(t.copySummary)}">${ICONS.copy}</button>` : ''}
        </div>
        ${bodyHtml}
      </div>
    </aside>
  `;
}

function renderRunInspector(rec, t, lang) {
  if (!rec) return '';
  const headLeft = !isTabMode()
    ? `<button type="button" class="mc-btn mc-btn-ghost mc-btn-xs" data-action="close-run-panel" style="margin-bottom:6px;padding-left:2px;">${ICONS.arrowLeft}<span>${esc(t.backToList)}</span></button>
       <div class="mc-insp-title mono">${esc(rec.verdict?.expectedModel || '—')}</div>
       <div class="mc-insp-sub">${esc([rec.engine, rec.effort, rec.account].filter(Boolean).join(' · '))}</div>`
    : `<div class="mc-insp-title mono">${esc(rec.verdict?.expectedModel || '—')}</div>
       <div class="mc-insp-sub">${esc([rec.engine, rec.effort, rec.account].filter(Boolean).join(' · '))}</div>`;

  return `
    <aside class="mc-inspector">
      <div class="mc-insp-head">
        <div class="mc-insp-title-wrap">${headLeft}</div>
        <div class="mc-hdr-right">
          <button type="button" class="mc-btn mc-btn-ghost mc-btn-icon mc-btn-xs" data-action="copy-summary" data-record-id="${esc(rec.id)}" title="${esc(t.copySummary)}">${ICONS.copy}</button>
          ${isTabMode() ? `<button type="button" class="mc-btn mc-btn-ghost mc-btn-icon mc-btn-xs" data-action="close-run-panel" title="${esc(t.closePanelTip)}">${ICONS.close}</button>` : ''}
        </div>
      </div>
      <div class="mc-inspector-body">${renderVerdictDetailBodyHtml(rec, t, { lang })}</div>
    </aside>
  `;
}

function renderRunsView(t, lang) {
  const history = Array.isArray(state.snapshot?.history) ? state.snapshot.history : [];
  const filtered = filterHistoryRuns(history, {
    agent: state.runsAgentFilter,
    status: state.runsStatusFilter,
  });
  const stats = computeHistoryStats(filtered);
  const hasOther = history.some((r) => r && (r.channel === 'api' || r.channel === 'manual' || !r.agent));

  const filterAgents = [
    { id: 'all', label: t.filterAll },
    { id: 'codex', label: 'Codex' },
    { id: 'agy', label: 'Antigravity' },
    { id: 'claude', label: 'Claude' },
    ...(hasOther ? [{ id: 'other', label: t.filterOther }] : []),
  ];

  const maxTiles = 40;
  const orderedTiles = filtered.slice(0, maxTiles).reverse();
  const padCount = Math.max(0, maxTiles - orderedTiles.length);
  const tiles = [];
  for (let i = 0; i < padCount; i++) tiles.push('<span class="heat-tile tile-empty" aria-hidden="true"></span>');
  for (const r of orderedTiles) {
    const st = r?.verdict?.status || 'inconclusive';
    const cls = st === 'verified' ? 'tile-success' : (st === 'downgraded' || st === 'mismatched') ? 'tile-danger' : st === 'mixed' ? 'tile-warning' : 'tile-neutral';
    const isSel = state.selectedRunId && r.id === state.selectedRunId ? ' is-selected' : '';
    const effTxt = r.effort ? ` [${r.effort}]` : '';
    const tip = `${fmtTime(r.at, lang)} · ${r.verdict?.expectedModel || '—'}${effTxt} → ${r.verdict?.predictedName || r.verdict?.predictedModel || '—'} (${recordScoreText(r.verdict)})`;
    tiles.push(`<button type="button" class="heat-tile ${cls}${isSel}" data-action="select-run" data-id="${esc(r.id)}" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`);
  }

  return `
    <div class="mc-runs-main">
      <div class="mc-filter-strip">
        <div class="mc-filter-chips">
          ${filterAgents.map((f) => `<button type="button" class="mc-chip" data-action="filter-agent" data-val="${esc(f.id)}" aria-pressed="${state.runsAgentFilter === f.id}">${esc(f.label)}</button>`).join('')}
        </div>
        <span class="mc-group-spacer"></span>
        <select id="runs-status-filter" class="compact-select" aria-label="${esc(t.filterStatusAll)}">
          <option value="all"${state.runsStatusFilter === 'all' ? ' selected' : ''}>${esc(t.filterStatusAll)}</option>
          <option value="verified"${state.runsStatusFilter === 'verified' ? ' selected' : ''}>${esc(t.statusVerified)}</option>
          <option value="downgraded"${state.runsStatusFilter === 'downgraded' ? ' selected' : ''}>${esc(t.statusDowngraded)}</option>
          <option value="mixed"${state.runsStatusFilter === 'mixed' ? ' selected' : ''}>${esc(t.statusMixed)}</option>
          <option value="inconclusive"${state.runsStatusFilter === 'inconclusive' ? ' selected' : ''}>${esc(t.statusInconclusive)}</option>
        </select>
      </div>

      <div class="mc-activity-strip">
        <div class="kpi-row">
          <div class="kpi-cell"><span class="kpi-label">${esc(t.passRate)}</span><span class="kpi-val tone-success-fg">${esc(stats.total ? fmtPct(stats.passRate, 0) : '—')}</span></div>
          <div class="kpi-cell"><span class="kpi-label">${esc(t.downgradeRate)}</span><span class="kpi-val tone-danger-fg">${esc(stats.total ? fmtPct(stats.downgradeRate, 0) : '—')}</span></div>
          <div class="kpi-cell"><span class="kpi-label">${esc(t.mixedRate)}</span><span class="kpi-val tone-warning-fg">${esc(stats.total ? fmtPct(stats.mixedRate, 0) : '—')}</span></div>
          <div class="kpi-cell"><span class="kpi-label">${esc(t.totalRuns)}</span><span class="kpi-val">${esc(String(stats.total))}</span></div>
        </div>
        <div class="heatmap" role="list">${tiles.join('')}</div>
      </div>

      <div class="mc-list-scroll">
        ${filtered.length === 0
          ? `<div class="mc-empty">${esc(history.length === 0 ? t.historyEmpty : t.runsEmptyFiltered)}</div>`
          : filtered.map((r) => {
              const v = r.verdict || {};
              const ic = statusIconMeta(v.status);
              const isSel = state.selectedRunId === r.id;
              const thinking = (r.samples || []).reduce((sum, s) => sum + (Number(s?.usage?.thinkingTokens) || 0), 0);
              const subParts = [r.account || r.engine];
              if (thinking > 0) subParts.push(`${thinking}t`);
              if (r.durationMs) subParts.push(fmtDuration(r.durationMs));
              subParts.push(fmtTime(r.at, lang));
              return `
                <div class="mc-hist-row" data-selected="${isSel}" data-action="select-run" data-id="${esc(r.id)}" role="button" tabindex="0">
                  <span class="st-ic ${ic.cls}">${ic.icon}</span>
                  <div class="mc-hist-main">
                    <div class="mc-hist-title">
                      <span class="mc-hist-expected mono">${esc(v.expectedModel || '—')}</span>
                      ${r.effort ? `<span class="effort-pill">${esc(r.effort)}</span>` : ''}
                      <span class="mc-hist-arrow">→</span>
                      <span class="mc-hist-pred">${esc(v.predictedName || v.predictedModel || '—')}</span>
                    </div>
                    <div class="mc-hist-sub">${esc(subParts.join(' · '))}</div>
                  </div>
                  <span class="mc-hist-score mono">${esc(recordScoreText(v))}</span>
                  <button type="button" class="mc-btn mc-btn-ghost mc-btn-icon mc-btn-xs mc-hist-del" data-action="delete-history" data-id="${esc(r.id)}" title="${esc(t.deleteItem)}" aria-label="${esc(t.deleteItem)}">${ICONS.trash}</button>
                </div>
              `;
            }).join('')}
      </div>
    </div>
  `;
}

function renderApiView(t, lang) {
  const hasKey = Boolean(state.snapshot?.hasApiKey);
  const savedName = String(state.snapshot?.apiProfile?.name || '').trim();
  const lastRec = findRecordById(state.lastToolRecordId);
  return `
    <div class="mc-list-scroll">
      <div class="mc-card">
        <div class="mc-engine-head">
          <h2 class="mc-card-title">${esc(t.navApi)}</h2>
          <div class="mc-hdr-right">
            ${savedName ? `<span class="mc-meta-pill mc-meta-pill-clip" title="${esc(savedName)}">${esc(savedName)}</span>` : ''}
            ${hasKey ? `<span class="mc-meta-pill is-pass">${esc(t.apiKeySaved)}</span>` : ''}
          </div>
        </div>
        <p class="mc-card-desc">${esc(t.toolsApiDesc)}</p>
        <div class="mc-field">
          <label for="api-name">${esc(t.apiNameLabel)}</label>
          <input id="api-name" class="mc-input" type="text" maxlength="60" value="${esc(state.apiName)}" placeholder="${esc(t.apiNamePlaceholder)}" />
        </div>
        <div class="mc-field">
          <label for="api-url">${esc(t.apiBaseUrl)}</label>
          <input id="api-url" class="mc-input mono" type="url" value="${esc(state.apiBaseUrl)}" placeholder="${esc(t.apiBasePlaceholder)}" />
        </div>
        <div class="mc-form-grid">
          <div class="mc-field">
            <label for="api-format">${esc(t.apiFormat)}</label>
            <select id="api-format" class="mc-select">
              <option value="responses"${state.apiFormat === 'responses' ? ' selected' : ''}>OpenAI Responses</option>
              <option value="chat_completions"${state.apiFormat === 'chat_completions' ? ' selected' : ''}>Chat Completions</option>
              <option value="messages"${state.apiFormat === 'messages' ? ' selected' : ''}>Anthropic Messages</option>
              <option value="gemini"${state.apiFormat === 'gemini' ? ' selected' : ''}>Gemini API</option>
            </select>
          </div>
          <div class="mc-field">
            <label for="api-engine">${esc(t.engineLabel)}</label>
            <select id="api-engine" class="mc-select">
              <option value="dubias"${state.apiEngine === 'dubias' ? ' selected' : ''}>${esc(t.engineDubias)}</option>
              <option value="traceone"${state.apiEngine === 'traceone' ? ' selected' : ''}>${esc(t.engineTraceOne)}</option>
            </select>
          </div>
        </div>
        <div class="mc-form-grid">
          <div class="mc-field">
            <label for="api-model">${esc(t.modelLabel)}</label>
            <input id="api-model" class="mc-input mono" value="${esc(state.apiModel)}" placeholder="gpt-6.2-astra" />
          </div>
          <div class="mc-field">
            <label for="api-effort">${esc(t.effortLabel)}</label>
            <select id="api-effort" class="mc-select">
              ${['', 'low', 'medium', 'high', 'xhigh', 'max'].map((v) => `<option value="${v}"${state.apiEffort === v ? ' selected' : ''}>${esc(v || t.effortDefault)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="mc-field">
          <label for="api-key">${esc(t.apiKeyLabel)}</label>
          <input id="api-key" class="mc-input mono" type="password" value="${esc(state.apiKeyDraft)}" placeholder="${esc(t.apiKeyPlaceholder)}" autocomplete="off" />
        </div>
        <div class="mc-btn-row">
          <button type="button" class="mc-btn mc-btn-secondary" data-action="save-api">${esc(t.apiSaveProfile)}</button>
          ${hasKey ? `<button type="button" class="mc-btn mc-btn-ghost" data-action="clear-key">${esc(t.apiKeyClear)}</button>` : ''}
          <button type="button" class="mc-btn mc-btn-primary mc-push-right" data-action="run-api"${state.running ? ' disabled' : ''}>${ICONS.play}<span>${esc(t.apiRunBtn)}</span></button>
        </div>
      </div>
      ${lastRec && lastRec.channel === 'api' ? `<div class="mc-card"><h2 class="mc-card-title">${esc(t.toolsLastResult)}</h2>${renderVerdictDetailBodyHtml(lastRec, t, { lang })}</div>` : ''}
    </div>
  `;
}

function renderManualView(t, lang) {
  const isT1 = state.manualEngine === 'traceone';
  const lastRec = findRecordById(state.lastToolRecordId);
  const challengesHtml = state.manualChallenges
    .map((ch, idx) => {
      const replyVal = state.manualReplies[idx] || '';
      const parsedCount = isT1 ? countPairsLocal(replyVal) : countIntegersLocal(replyVal);
      const minNums = Math.max(80, Math.ceil((ch.expected_count || 300) * 0.55));
      const countText = isT1
        ? fmtTemplate(t.manualPairsParsed, { count: parsedCount })
        : fmtTemplate(t.manualNumsParsed, { count: parsedCount, min: minNums });
      return `
        <div class="challenge-box">
          <div class="challenge-head">
            <span class="challenge-title">${isT1 ? 'TraceOne 48-Pairs' : `Dubias #${idx + 1} (${ch.expected_count})`}</span>
            <div class="mc-hdr-right">
              <button type="button" class="mc-btn mc-btn-secondary mc-btn-xs" data-action="copy-challenge" data-idx="${idx}">${esc(t.manualCopy)}</button>
              <button type="button" class="mc-btn mc-btn-secondary mc-btn-xs" data-action="push-challenge" data-idx="${idx}">${esc(t.manualPush)}</button>
            </div>
          </div>
          <div class="challenge-preview">${esc(ch.prompt)}</div>
          <div class="mc-field">
            <label><span>#${idx + 1}</span><span class="mono" id="manual-count-${idx}">${esc(countText)}</span></label>
            <textarea class="mc-textarea" data-manual-reply="${idx}" placeholder="${esc(t.manualPastePlaceholder)}">${esc(replyVal)}</textarea>
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="mc-list-scroll">
      <div class="mc-card">
        <h2 class="mc-card-title">${esc(t.navManual)}</h2>
        <p class="mc-card-desc">${esc(t.toolsManualDesc)}</p>
        <div class="mc-form-grid">
          <div class="mc-field">
            <label for="manual-engine">${esc(t.engineLabel)}</label>
            <select id="manual-engine" class="mc-select">
              <option value="traceone"${isT1 ? ' selected' : ''}>${esc(t.engineTraceOne)}</option>
              <option value="dubias"${!isT1 ? ' selected' : ''}>${esc(t.engineDubias)}</option>
            </select>
          </div>
          ${isT1
            ? `<div class="mc-field">
                 <label for="manual-platform">${esc(t.manualPlatform)}</label>
                 <select id="manual-platform" class="mc-select">
                   <option value="codex"${state.manualPlatform === 'codex' ? ' selected' : ''}>${esc(t.manualPlatformCodex)}</option>
                   <option value="antigravity"${state.manualPlatform === 'antigravity' ? ' selected' : ''}>${esc(t.manualPlatformAgy)}</option>
                 </select>
               </div>`
            : `<div class="mc-field">
                 <label for="manual-model">${esc(t.modelLabel)}</label>
                 <input id="manual-model" class="mc-input mono" value="${esc(state.manualExpectedModel)}" />
               </div>`}
        </div>
        ${isT1 ? `<div class="mc-field"><label for="manual-model">${esc(t.modelLabel)}</label><input id="manual-model" class="mc-input mono" value="${esc(state.manualExpectedModel)}" /></div>` : ''}
        <div class="mc-btn-row">
          <button type="button" class="mc-btn mc-btn-secondary" data-action="generate-manual">${esc(t.manualGenerate)}</button>
          ${state.manualChallenges.length > 0 ? `<button type="button" class="mc-btn mc-btn-primary" data-action="score-manual">${esc(t.manualScoreBtn)}</button>` : ''}
        </div>
        ${challengesHtml || `<p class="mc-card-desc">${esc(t.manualEmptyHint)}</p>`}
      </div>
      ${lastRec && lastRec.channel === 'manual' ? `<div class="mc-card"><h2 class="mc-card-title">${esc(t.toolsLastResult)}</h2>${renderVerdictDetailBodyHtml(lastRec, t, { lang })}</div>` : ''}
    </div>
  `;
}

function renderEngineView(t) {
  const dub = state.snapshot?.engines?.dubias || {};
  const t1 = state.snapshot?.engines?.traceone || {};
  const bankPill = dub.modelCount > 0
    ? `<span class="mc-meta-pill is-pass">${esc(fmtTemplate(t.bankReady, { count: dub.modelCount }))}</span>`
    : `<span class="mc-meta-pill">${esc(t.bankNotCached)}</span>`;

  return `
    <div class="mc-list-scroll">
      <div class="mc-card">
        <div class="mc-engine-head">
          <h2 class="mc-card-title">${esc(t.navEngine)}</h2>
          <div class="mc-hdr-right">
            ${bankPill}
            <span class="mc-meta-pill">${esc(fmtTemplate(t.traceOneReady, { count: t1.totalRoutes || 17 }))}</span>
          </div>
        </div>
        <p class="mc-card-desc">${esc(t.toolsEngineDesc)}</p>
        <div class="mc-form-grid">
          <div class="mc-field">
            <label for="adv-engine">${esc(t.engineLabel)}</label>
            <select id="adv-engine" class="mc-select">
              <option value="auto"${state.engineOverride === 'auto' ? ' selected' : ''}>${esc(t.engineAuto)}</option>
              <option value="traceone"${state.engineOverride === 'traceone' ? ' selected' : ''}>${esc(t.engineTraceOne)}</option>
              <option value="dubias"${state.engineOverride === 'dubias' ? ' selected' : ''}>${esc(t.engineDubias)}</option>
            </select>
          </div>
          <div class="mc-field">
            <label for="adv-effort">${esc(t.effortOverrideLabel)}</label>
            <select id="adv-effort" class="mc-select">
              <option value=""${state.customEffort === '' ? ' selected' : ''}>${esc(t.effortAutoLow)}</option>
              ${['low', 'medium', 'high', 'xhigh', 'max'].map((e) => `<option value="${e}"${state.customEffort === e ? ' selected' : ''}>${e}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="mc-form-grid">
          <div class="mc-field">
            <label for="adv-conc">${esc(t.concurrencyLabel)}</label>
            <select id="adv-conc" class="mc-select">
              ${[1, 2, 3].map((n) => `<option value="${n}"${Number(state.concurrency) === n ? ' selected' : ''}>${n}</option>`).join('')}
            </select>
          </div>
          <div class="mc-field">
            <label>&nbsp;</label>
            <button type="button" class="mc-btn mc-btn-secondary" data-action="update-bank"${state.updatingBank ? ' disabled' : ''}>${esc(state.updatingBank ? t.updatingBank : t.updateBank)}</button>
          </div>
        </div>
        <p class="mc-card-desc">${esc(t.engineHint)}</p>
        <div class="subtle-note"><strong>${esc(t.disclaimerTitle)}:</strong> ${esc(t.disclaimerBody)}</div>
        <div>
          <button type="button" class="btn-link" data-action="nav-view" data-view="method">${esc(t.viewMethodLink)}</button>
        </div>
      </div>
    </div>
  `;
}

function renderMethodView(t) {
  return `
    <div class="mc-list-scroll">
      <p class="mc-view-intro">${esc(t.methodSubtitle)}</p>
      ${renderMethodologyHtml(t, state.snapshot?.engines || {})}
    </div>
  `;
}

function render() {
  const lang = currentLang();
  const t = tFor(lang);
  document.documentElement.lang = lang;

  if (state.loading) {
    appEl.innerHTML = `<div class="app-loading">${esc(t.loading)}</div>`;
    return;
  }

  // Preserve list/inspector scroll positions and filter focus across updates.
  const activeEl = document.activeElement;
  const keepFilterFocus = activeEl?.id === 'model-filter-input';
  const selStart = keepFilterFocus ? activeEl.selectionStart : null;
  const selEnd = keepFilterFocus ? activeEl.selectionEnd : null;
  const prevListScroll = appEl.querySelector('.mc-list-scroll')?.scrollTop || 0;
  const prevInspScroll = appEl.querySelector('.mc-inspector-body')?.scrollTop || 0;

  let bodyContent = '';
  let inspectorHtml = '';

  if (state.activeView === 'runs') {
    bodyContent = renderRunsView(t, lang);
    if (state.selectedRunId) {
      const rec = findRecordById(state.selectedRunId);
      if (rec) inspectorHtml = renderRunInspector(rec, t, lang);
    }
  } else if (state.activeView === 'api') {
    bodyContent = renderApiView(t, lang);
  } else if (state.activeView === 'manual') {
    bodyContent = renderManualView(t, lang);
  } else if (state.activeView === 'engine') {
    bodyContent = renderEngineView(t);
  } else if (state.activeView === 'method') {
    bodyContent = renderMethodView(t);
  } else {
    bodyContent = renderMonitorList(t);
    if (state.inspectedKey) {
      const entry = findEntryByKey(state.inspectedKey, t);
      if (entry) inspectorHtml = renderModelInspector(entry, t, lang);
    }
  }

  const batch = state.batch?.running ? state.batch : null;
  const progressPct = batch
    ? Math.max(8, Math.round((Math.min(batch.completed || 0, Math.max(1, batch.total || 1)) / Math.max(1, batch.total || 1)) * 100))
    : 38;
  const noticeHtml = state.notice
    ? `<div class="mc-notice-bar ${state.notice.type === 'err' ? 'is-err' : 'is-ok'}">${esc(state.notice.text)}</div>`
    : '';

  appEl.innerHTML = `
    <div class="mc-shell${isTabMode() ? '' : ' is-panel'}">
      ${isTabMode() ? renderSidebar(t) : ''}
      <main class="mc-page">
        ${(state.running || state.updatingBank) ? `<div class="mc-progress-rail"><div class="mc-progress-fill" style="width:${progressPct}%"></div></div>` : ''}
        ${renderPageHeader(t)}
        ${renderPanelProgressBar(t)}
        ${isMonitorView() ? renderOverrideStrip(t) : ''}
        ${noticeHtml}
        ${isMonitorView() ? renderFilterStrip(t) : ''}
        <div class="mc-body">
          ${bodyContent}
          ${inspectorHtml}
        </div>
        ${state.toast ? `<div class="mc-toast">${esc(state.toast)}</div>` : ''}
      </main>
    </div>
  `;

  const nextList = appEl.querySelector('.mc-list-scroll');
  if (nextList) nextList.scrollTop = prevListScroll;
  const nextInsp = appEl.querySelector('.mc-inspector-body');
  if (nextInsp) nextInsp.scrollTop = prevInspScroll;

  if (keepFilterFocus) {
    const inp = document.getElementById('model-filter-input');
    if (inp) {
      inp.focus();
      if (typeof selStart === 'number' && typeof selEnd === 'number') {
        try { inp.setSelectionRange(selStart, selEnd); } catch { /* ignore */ }
      }
    }
  }
}

function startProgressTicker() {
  if (state.progressTimer) return;
  state.progressTimer = setInterval(() => {
    if (!state.running && !state.updatingBank) {
      clearInterval(state.progressTimer);
      state.progressTimer = null;
      return;
    }
    const nowMs = Date.now();
    const fallbackStart = state.progress?.startedAt || state.batch?.startedAt || 0;
    const nodes = appEl.querySelectorAll('.progress-time, .mc-live-time');
    for (const el of nodes) {
      const ts = Number(el.dataset.startedAt) || fallbackStart;
      el.textContent = fmtElapsedSeconds(ts, nowMs);
    }
  }, 200);
}

async function launchBatch(mode, label, items) {
  const t = tFor(currentLang());
  if (!Array.isArray(items) || items.length === 0) return;
  const startTs = Date.now();
  state.notice = null;
  state.running = true;
  state.runningKey = items[0]?.agent && items[0]?.model ? makeKey(items[0].agent, items[0].model) : '';
  state.batch = {
    id: 'optimistic',
    mode,
    label,
    startedAt: startTs,
    finishedAt: null,
    running: true,
    cancelled: false,
    total: items.length,
    completed: 0,
    currentIndex: 0,
    items: items.map((it, index) => ({
      index,
      agent: it.agent || '',
      model: it.model || '',
      modelLabel: it.model || '',
      effort: it.effort || '',
      engine: it.engine || '',
      status: index === 0 ? 'running' : 'queued',
      startedAt: index === 0 ? startTs : null,
      recordId: null,
    })),
  };
  state.progress = { phase: 'probing', startedAt: startTs };
  startProgressTicker();
  render();

  try {
    const res = await req('fp.runBatch', { mode, label, items }, 30_000);
    if (!res?.ok) {
      state.running = false;
      state.runningKey = '';
      state.batch = null;
      state.progress = null;
      showNotice('err', errorText(res?.error, t));
      return;
    }
    state.batch = res.batch || null;
    render();
  } catch (err) {
    state.running = false;
    state.runningKey = '';
    state.batch = null;
    state.progress = null;
    showNotice('err', errorText(err?.message || err, t));
  }
}

function buildItemFromEntry(entry, effortOverride = null) {
  return {
    channel: 'cli',
    agent: entry.subId,
    model: entry.model.id,
    effort: effortOverride !== null ? effortOverride : effectiveEffortFor(entry.model),
    engine: state.engineOverride,
    concurrency: state.concurrency,
    account: entry.acct.matchEmail,
  };
}

appEl.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const t = tFor(currentLang());

  if (action === 'nav-view') {
    state.activeView = btn.dataset.view || 'all';
    state.openPopover = null;
    state.checkedKeys.clear();
    state.showOtherModels = false;
    state.notice = null;
    if (!isMonitorView()) state.inspectedKey = '';
    if (state.activeView !== 'runs') state.selectedRunId = null;
    render();
  } else if (action === 'toggle-popover') {
    ev.stopPropagation();
    const key = btn.dataset.val;
    state.openPopover = state.openPopover === key ? null : key;
    render();
  } else if (action === 'pick-account') {
    ev.stopPropagation();
    if (state.running) return;
    const subId = btn.dataset.sub;
    const acctId = btn.dataset.acct || '';
    const sub = subById(subId);
    state.openPopover = null;
    if (sub) {
      state.accountBySub[subId] = acctId;
      state.checkedKeys.clear();
      render();
      if (acctId && sub.accounts?.length > 1 && acctId !== sub.activeAccountId) {
        const res = await req('fp.selectAccount', { agent: sub.id, accountId: acctId }).catch((e) => ({ ok: false, error: e?.message || String(e) }));
        if (res?.ok && res.snapshot) {
          state.snapshot = res.snapshot;
          render();
        } else {
          showNotice('err', `${t.errAccountSwitch}: ${res?.error || ''}`);
        }
      }
    }
  } else if (action === 'toggle-group') {
    const subId = btn.dataset.sub;
    if (state.collapsedGroups.has(subId)) state.collapsedGroups.delete(subId);
    else state.collapsedGroups.add(subId);
    render();
  } else if (action === 'toggle-search') {
    state.searchOpen = !state.searchOpen;
    render();
    if (state.searchOpen) {
      document.getElementById('model-filter-input')?.focus();
    }
  } else if (action === 'focus-issues') {
    state.searchOpen = true;
    state.statusFilter = 'issue';
    render();
  } else if (action === 'refresh') {
    state.openPopover = null;
    await loadSnapshot(true);
  } else if (action === 'open-tab') {
    state.openPopover = null;
    render();
    try {
      const res = await req('fp.openTab', {});
      if (!res?.ok) showNotice('err', t.errOpenTab);
    } catch {
      showNotice('err', t.errOpenTab);
    }
  } else if (action === 'toggle-lang') {
    const next = currentLang() === 'zh-CN' ? 'en' : 'zh-CN';
    state.langSetting = next;
    state.openPopover = null;
    render();
    req('fp.setSettings', { language: next }).catch(() => {});
  } else if (action === 'set-status-filter') {
    state.statusFilter = btn.dataset.val || 'all';
    render();
  } else if (action === 'clear-filter') {
    state.filterQuery = '';
    state.statusFilter = 'all';
    render();
  } else if (action === 'toggle-check') {
    ev.stopPropagation();
    if (state.running) return;
    const key = btn.dataset.key;
    if (!key) return;
    if (state.checkedKeys.has(key)) state.checkedKeys.delete(key);
    else state.checkedKeys.add(key);
    render();
  } else if (action === 'clear-checks') {
    state.checkedKeys.clear();
    render();
  } else if (action === 'inspect-entry') {
    const key = btn.dataset.key;
    if (!key) return;
    state.inspectedKey = key;
    state.openPopover = null;
    state.manualExpectedModel = parseKey(key).modelId;
    render();
  } else if (action === 'close-inspector') {
    state.inspectedKey = '';
    render();
  } else if (action === 'close-run-panel') {
    state.selectedRunId = null;
    render();
  } else if (action === 'inspect-model-run') {
    ev.stopPropagation();
    const recId = btn.dataset.recordId;
    if (state.inspectedKey && recId) {
      state.inspectedRunByKey[state.inspectedKey] = recId;
      render();
    }
  } else if (action === 'inspect-model-latest') {
    ev.stopPropagation();
    if (state.inspectedKey) {
      delete state.inspectedRunByKey[state.inspectedKey];
      render();
    }
  } else if (action === 'toggle-other') {
    state.showOtherModels = !state.showOtherModels;
    render();
  } else if (action === 'clear-effort') {
    if (state.running) return;
    state.customEffort = '';
    render();
  } else if (action === 'clear-engine') {
    if (state.running) return;
    state.engineOverride = 'auto';
    req('fp.setSettings', { defaultEngine: 'auto' }).catch(() => {});
    render();
  } else if (action === 'run-entry') {
    ev.stopPropagation();
    const entry = findEntryByKey(btn.dataset.key, t);
    if (!entry) return;
    state.inspectedKey = entry.key;
    delete state.inspectedRunByKey[entry.key];
    const item = buildItemFromEntry(entry);
    await launchBatch('single', `${entry.model.id}${item.effort ? ` ${item.effort}` : ''}`, [item]);
  } else if (action === 'run-group') {
    ev.stopPropagation();
    const sub = subById(btn.dataset.sub);
    if (!sub) return;
    const { coreEntries } = buildEntriesForSub(sub, t);
    const items = coreEntries.filter((e) => e.ok).map((e) => buildItemFromEntry(e));
    if (items.length === 0) return;
    await launchBatch(items.length === 1 ? 'single' : 'all-models', `${sub.name} (${items.length})`, items);
  } else if (action === 'run-efforts') {
    ev.stopPropagation();
    const entry = findEntryByKey(btn.dataset.key || state.inspectedKey, t);
    if (!entry) return;
    const effs = effortsOfModel(entry.model);
    if (effs.length === 0) return;
    const items = effs.map((eff) => buildItemFromEntry(entry, eff));
    await launchBatch('all-efforts', `${entry.model.label || entry.model.id} (All Efforts)`, items);
  } else if (action === 'run-checked') {
    const items = [...state.checkedKeys]
      .map((k) => findEntryByKey(k, t))
      .filter((e) => e && e.ok)
      .map((e) => buildItemFromEntry(e));
    if (items.length === 0) return;
    await launchBatch(items.length === 1 ? 'single' : 'subset', `${items.length} Selected`, items);
  } else if (action === 'run-all-visible') {
    const { coreEntries, otherEntries } = buildEntriesForView(state.activeView, t);
    const filteredCore = filterModelEntries(coreEntries, { query: state.filterQuery, status: state.statusFilter });
    const filteredOther = state.showOtherModels ? filterModelEntries(otherEntries, { query: state.filterQuery, status: state.statusFilter }) : [];
    const items = [...filteredCore, ...filteredOther].filter((e) => e.ok).map((e) => buildItemFromEntry(e));
    if (items.length === 0) return;
    await launchBatch('all-models', `${viewLabelAndCount(state.activeView, t)[0]} (${items.length})`, items);
  } else if (action === 'cancel-run') {
    ev.stopPropagation();
    await req('fp.cancel', {}).catch(() => {});
  } else if (action === 'filter-agent') {
    state.runsAgentFilter = btn.dataset.val || 'all';
    state.selectedRunId = null;
    render();
  } else if (action === 'select-run') {
    state.selectedRunId = btn.dataset.id;
    render();
  } else if (action === 'delete-history') {
    ev.stopPropagation();
    const res = await req('fp.deleteHistoryItem', { id: btn.dataset.id });
    if (res?.ok) {
      state.snapshot.history = res.history;
      if (state.selectedRunId === btn.dataset.id) state.selectedRunId = null;
      if (state.lastToolRecordId === btn.dataset.id) state.lastToolRecordId = null;
      render();
    }
  } else if (action === 'clear-history') {
    const res = await req('fp.clearHistory', {});
    if (res?.ok) {
      state.snapshot.history = [];
      state.selectedRunId = null;
      state.inspectedRunByKey = {};
      state.lastToolRecordId = null;
      render();
    }
  } else if (action === 'copy-summary') {
    ev.stopPropagation();
    const rec = findRecordById(btn.dataset.recordId) || state.snapshot?.history?.[0];
    if (rec) {
      await navigator.clipboard.writeText(formatDiagnosticSummaryLocal(rec)).catch(() => {});
      showToast(t.summaryCopied);
    }
  } else if (action === 'run-api') {
    const apiName = state.apiName.trim();
    const apiModel = state.apiModel.trim();
    const batchLabel = apiName ? (apiModel ? `${apiName} · ${apiModel}` : apiName) : (apiModel || 'API');
    await launchBatch('single', batchLabel, [{
      channel: 'api',
      name: apiName,
      baseUrl: state.apiBaseUrl.trim(),
      api: state.apiFormat,
      model: apiModel,
      effort: state.apiEffort,
      engine: state.apiEngine,
      apiKey: state.apiKeyDraft.trim(),
      concurrency: state.apiEngine === 'dubias' ? 3 : 1,
    }]);
    state.apiKeyDraft = '';
  } else if (action === 'update-bank') {
    state.updatingBank = true;
    state.notice = null;
    state.progress = { phase: 'updating_bank', startedAt: Date.now() };
    startProgressTicker();
    render();
    try {
      const res = await req('fp.updateBank', {}, 120_000);
      if (res?.ok) {
        state.snapshot.engines.dubias = res.dubias;
        showNotice('ok', fmtTemplate(t.bankReady, { count: res.dubias.modelCount }));
      } else {
        showNotice('err', `${t.errBankFailed}: ${res?.error || ''}`);
      }
    } catch (err) {
      showNotice('err', `${t.errBankFailed}: ${err?.message || err}`);
    } finally {
      state.updatingBank = false;
      state.progress = null;
      render();
    }
  } else if (action === 'save-api') {
    try {
      const res = await req('fp.saveApiProfile', {
        name: state.apiName.trim(),
        baseUrl: state.apiBaseUrl.trim(),
        api: state.apiFormat,
        model: state.apiModel.trim(),
        effort: state.apiEffort,
        apiKey: state.apiKeyDraft.trim(),
      });
      if (res?.ok) {
        state.snapshot.apiProfile = res.apiProfile;
        state.apiName = res.apiProfile.name || '';
        state.snapshot.hasApiKey = res.hasApiKey;
        state.apiKeyDraft = '';
        showNotice('ok', t.apiSavedMsg);
      } else {
        showNotice('err', errorText(res?.error, t));
      }
    } catch (err) {
      showNotice('err', errorText(err?.message || err, t));
    }
  } else if (action === 'clear-key') {
    await req('fp.clearApiKey', {});
    state.snapshot.hasApiKey = false;
    state.apiKeyDraft = '';
    render();
  } else if (action === 'generate-manual') {
    const res = await req('fp.generateManual', { engine: state.manualEngine });
    if (res?.ok) {
      state.manualChallenges = res.challenges || [];
      state.manualReplies = state.manualChallenges.map(() => '');
      state.notice = null;
      render();
    }
  } else if (action === 'copy-challenge') {
    const ch = state.manualChallenges[Number(btn.dataset.idx)];
    if (ch?.prompt) {
      await navigator.clipboard.writeText(ch.prompt).catch(() => {});
      showToast(t.manualCopied);
    }
  } else if (action === 'push-challenge') {
    const ch = state.manualChallenges[Number(btn.dataset.idx)];
    if (ch?.prompt) {
      const res = await req('fp.pushPrompt', { prompt: ch.prompt });
      if (res?.ok) showNotice('ok', t.manualPushed);
      else showNotice('err', errorText(res?.error, t));
    }
  } else if (action === 'score-manual') {
    const payload =
      state.manualEngine === 'traceone'
        ? { engine: 'traceone', platform: state.manualPlatform, expectedModel: state.manualExpectedModel.trim(), text: state.manualReplies[0] || '' }
        : {
            engine: 'dubias',
            expectedModel: state.manualExpectedModel.trim(),
            outputs: state.manualChallenges.map((ch, idx) => ({ expected_count: ch.expected_count, text: state.manualReplies[idx] || '' })),
          };
    try {
      const res = await req('fp.scoreManual', payload, 120_000);
      if (res?.ok) {
        state.snapshot.history = res.history || state.snapshot.history;
        state.lastToolRecordId = res.record?.id || null;
        showNotice('ok', t.verdictTitle);
      } else {
        showNotice('err', errorText(res?.error, t));
      }
    } catch (err) {
      showNotice('err', errorText(err?.message || err, t));
    }
  }
});

appEl.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.id === 'model-filter-input') {
    state.filterQuery = el.value;
    render();
  } else if (el.id === 'api-name') state.apiName = el.value;
  else if (el.id === 'api-url') state.apiBaseUrl = el.value;
  else if (el.id === 'api-model') state.apiModel = el.value;
  else if (el.id === 'api-key') state.apiKeyDraft = el.value;
  else if (el.id === 'manual-model') state.manualExpectedModel = el.value;
  else if (el.dataset.manualReply !== undefined) {
    const idx = Number(el.dataset.manualReply);
    state.manualReplies[idx] = el.value;
    const countEl = document.getElementById(`manual-count-${idx}`);
    if (countEl) {
      const t = tFor(currentLang());
      const ch = state.manualChallenges[idx];
      countEl.textContent = state.manualEngine === 'traceone'
        ? fmtTemplate(t.manualPairsParsed, { count: countPairsLocal(el.value) })
        : fmtTemplate(t.manualNumsParsed, { count: countIntegersLocal(el.value), min: Math.max(80, Math.ceil(((ch?.expected_count) || 300) * 0.55)) });
    }
  }
});

appEl.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.id === 'runs-status-filter') {
    state.runsStatusFilter = el.value;
    state.selectedRunId = null;
    render();
  } else if (el.id === 'inline-effort' || el.id === 'adv-effort') {
    state.customEffort = el.value;
    render();
  } else if (el.id === 'adv-engine') {
    state.engineOverride = el.value;
    req('fp.setSettings', { defaultEngine: el.value }).catch(() => {});
    render();
  } else if (el.id === 'adv-conc') {
    state.concurrency = Number(el.value) || 1;
    req('fp.setSettings', { dubiasConcurrency: state.concurrency }).catch(() => {});
  } else if (el.id === 'api-format') state.apiFormat = el.value;
  else if (el.id === 'api-engine') state.apiEngine = el.value;
  else if (el.id === 'api-effort') state.apiEffort = el.value;
  else if (el.id === 'manual-engine') {
    state.manualEngine = el.value;
    state.manualChallenges = [];
    state.manualReplies = ['', '', ''];
    render();
  } else if (el.id === 'manual-platform') state.manualPlatform = el.value;
});

document.addEventListener('keydown', (ev) => {
  const tag = (ev.target?.tagName || '').toLowerCase();
  const inField = tag === 'input' || tag === 'textarea' || tag === 'select';
  if (ev.key === '/' && !inField && isMonitorView() && !ev.metaKey && !ev.ctrlKey) {
    ev.preventDefault();
    state.searchOpen = true;
    render();
    document.getElementById('model-filter-input')?.focus();
  } else if (ev.key === 'Escape') {
    if (state.openPopover) {
      state.openPopover = null;
      render();
    } else if (state.inspectedKey) {
      state.inspectedKey = '';
      render();
    } else if (state.selectedRunId) {
      state.selectedRunId = null;
      render();
    } else if (state.searchOpen && !state.filterQuery && state.statusFilter === 'all') {
      state.searchOpen = false;
      render();
    }
  }
});

document.addEventListener('click', (ev) => {
  if (state.openPopover && !ev.target.closest('.mc-scope-wrap') && !ev.target.closest('.mc-acct-wrap')) {
    state.openPopover = null;
    render();
  }
});

if (orca?.on) {
  orca.on('theme', (p) => {
    if (p?.colorScheme === 'light' || p?.colorScheme === 'dark') {
      state.orcaTheme = p.colorScheme;
      applyTheme();
    }
  });
}

if (orca?.plugin?.on) {
  orca.plugin.on('fp.progress', (payload) => {
    if (!payload) return;
    if (payload.batch) {
      state.batch = payload.batch;
      if (payload.phase !== 'idle') state.running = Boolean(payload.batch.running);
      const runIt = (payload.batch.items || []).find((it) => it.status === 'running');
      state.runningKey = runIt?.agent && runIt?.model ? makeKey(runIt.agent, runIt.model) : '';
    }
    if (Array.isArray(payload.history) && state.snapshot) {
      state.snapshot.history = payload.history;
      if (['api', 'manual'].includes(state.activeView) && payload.history[0]?.id) {
        state.lastToolRecordId = payload.history[0].id;
      }
    }
    if (payload.phase === 'idle') {
      state.running = false;
      state.runningKey = '';
      state.progress = null;
      loadSnapshot(false);
      return;
    }
    state.progress = {
      phase: payload.phase || 'probing',
      message: payload.message || '',
      startedAt: payload.batch?.startedAt || state.progress?.startedAt || Date.now(),
    };
    startProgressTicker();
    render();
  });

  orca.plugin.on('fp.changed', () => {
    if (!state.running && !state.updatingBank) loadSnapshot(false);
  });
}

if (document.body?.dataset?.mode === 'tab' && orca?.document?.get) {
  orca.document.get().catch(() => {});
}

let lastWasTabMode = isTabMode();
window.addEventListener('resize', () => {
  const nowTab = isTabMode();
  if (nowTab !== lastWasTabMode) {
    lastWasTabMode = nowTab;
    render();
  }
});

loadSnapshot(false);
