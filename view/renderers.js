// Pure HTML renderers for Batch Matrix, Verdict Card, and compact 40-run History Heatmap.
// Zero DOM dependencies; directly unit-testable in Node.
import { esc, fmtDuration, fmtElapsedSeconds, fmtPct, fmtRelativeAge, fmtScore, fmtTime, fmtTokens } from './format.js';
import { fmtTemplate } from './i18n.js';

const STATUS_META = {
  verified: { key: 'statusVerified', cls: 'tone-success', glyph: '✓' },
  downgraded: { key: 'statusDowngraded', cls: 'tone-danger', glyph: '↓' },
  mismatched: { key: 'statusMismatched', cls: 'tone-danger', glyph: '≠' },
  mixed: { key: 'statusMixed', cls: 'tone-warning', glyph: '~' },
  inconclusive: { key: 'statusInconclusive', cls: 'tone-neutral', glyph: '?' },
};

const REASON_KEY = {
  out_of_bank: 'reasonOutOfBank',
  not_model_like: 'reasonNotModel',
  no_expected_model: 'reasonNoExpected',
  partial_samples: 'reasonPartial',
  invalid_format: 'reasonInvalidFormat',
  low_confidence: 'reasonLowConfidence',
  rejected_unknown: 'reasonRejectedUnknown',
};

function finiteNum(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function sumThinkingTokens(samples) {
  if (!Array.isArray(samples)) return 0;
  let total = 0;
  for (const s of samples) {
    total += Number(s?.usage?.thinkingTokens) || 0;
  }
  return total;
}

function formatPrimaryMetricText(v) {
  const prob = finiteNum(v?.probability);
  if (prob !== null) return fmtPct(prob);
  const supp = finiteNum(v?.support);
  if (supp !== null) return fmtPct(supp);
  return '—';
}

const CLAUDE_ALIAS_PATTERNS = {
  opus: /^claude-opus\b/i,
  sonnet: /^claude-sonnet\b/i,
  haiku: /^claude-haiku\b/i,
  fable: /^claude-fable\b/i,
};

function stripEffortSuffix(id) {
  return String(id || '').replace(/-(?:low|medium|high|xhigh|max)$/i, '');
}

function modelMatchesExpected(modelId, expectedLower) {
  const mId = String(modelId || '').trim().toLowerCase();
  if (!mId || !expectedLower) return false;
  if (expectedLower === mId) return true;
  if (stripEffortSuffix(expectedLower) === stripEffortSuffix(mId)) return true;
  const aliasPat = CLAUDE_ALIAS_PATTERNS[mId];
  if (aliasPat && aliasPat.test(expectedLower)) return true;
  const expPat = CLAUDE_ALIAS_PATTERNS[expectedLower];
  if (expPat && expPat.test(mId)) return true;
  return false;
}

export function buildLatestModelStatusMap(
  history = [],
  subId = '',
  accountLabel = '',
  models = [],
  nowMs = Date.now()
) {
  const out = new Map();
  if (!Array.isArray(history) || !Array.isArray(models) || models.length === 0) return out;
  const acctNorm = String(accountLabel || '').trim().toLowerCase();
  const ordered = [...history].sort((a, b) => (Number(b?.at) || 0) - (Number(a?.at) || 0));

  for (const r of ordered) {
    if (!r || r.channel === 'api') continue;
    if (subId && r.agent && r.agent !== subId) continue;
    const rAcct = String(r.account || '').trim().toLowerCase();
    if (acctNorm && rAcct && rAcct !== acctNorm) continue;

    const rawExp = String(r.verdict?.expectedModel || '').trim().toLowerCase();
    if (!rawExp) continue;

    const rawStatus = r.verdict?.status;
    const status =
      rawStatus === 'verified'
        ? 'pass'
        : rawStatus === 'downgraded' || rawStatus === 'mismatched'
          ? 'fail'
          : 'warn';
    const scoreVal = finiteNum(r.verdict?.probability) ?? finiteNum(r.verdict?.support);
    const scoreText = scoreVal !== null ? `${Math.round(scoreVal * 100)}%` : '—';
    const ageText = fmtRelativeAge(r.at, nowMs);

    for (const m of models) {
      if (!m?.id || out.has(m.id)) continue;
      if (modelMatchesExpected(m.id, rawExp)) {
        out.set(m.id, {
          status,
          scoreText,
          ageText,
          effort: r.effort || '',
          recordId: r.id || null,
        });
      }
    }
    if (out.size >= models.length) break;
  }

  return out;
}

export function filterModelEntries(entries = [], { query = '', status = 'all' } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const q = String(query || '').trim().toLowerCase();
  return list.filter((entry) => {
    if (!entry) return false;
    if (status && status !== 'all') {
      const st = entry.latestStatus || 'none';
      if (status === 'issue') {
        if (st !== 'fail' && st !== 'warn') return false;
      } else if (st !== status) {
        return false;
      }
    }
    if (q) {
      const idTxt = String(entry.model?.id || '').toLowerCase();
      const labelTxt = String(entry.model?.label || '').toLowerCase();
      const subTxt = String(entry.subName || '').toLowerCase();
      if (!idTxt.includes(q) && !labelTxt.includes(q) && !subTxt.includes(q)) return false;
    }
    return true;
  });
}

export function computeHealthPulse(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  const total = list.length;
  if (total === 0) {
    return { total: 0, pass: 0, fail: 0, warn: 0, none: 0, passPct: 0, warnPct: 0, failPct: 0, nonePct: 0 };
  }
  let pass = 0;
  let fail = 0;
  let warn = 0;
  let none = 0;
  for (const e of list) {
    const st = e?.latestStatus || 'none';
    if (st === 'pass') pass += 1;
    else if (st === 'fail') fail += 1;
    else if (st === 'warn') warn += 1;
    else none += 1;
  }
  return {
    total,
    pass,
    fail,
    warn,
    none,
    passPct: (pass / total) * 100,
    warnPct: (warn / total) * 100,
    failPct: (fail / total) * 100,
    nonePct: (none / total) * 100,
  };
}

export function computeHistoryStats(history = []) {
  const list = Array.isArray(history) ? history : [];
  const total = list.length;
  if (total === 0) {
    return { total: 0, verified: 0, downgraded: 0, mixed: 0, inconclusive: 0, passRate: 0, downgradeRate: 0, mixedRate: 0 };
  }
  let verified = 0;
  let downgraded = 0;
  let mixed = 0;
  let inconclusive = 0;
  for (const r of list) {
    const st = r?.verdict?.status;
    if (st === 'verified') verified += 1;
    else if (st === 'downgraded' || st === 'mismatched') downgraded += 1;
    else if (st === 'mixed') mixed += 1;
    else inconclusive += 1;
  }
  return {
    total,
    verified,
    downgraded,
    mixed,
    inconclusive,
    passRate: verified / total,
    downgradeRate: downgraded / total,
    mixedRate: mixed / total,
  };
}

export function renderBatchMatrixHtml(batch, selectedRecordId = null, t = {}) {
  if (!batch || !Array.isArray(batch.items) || batch.items.length === 0) return '';
  if (batch.items.length === 1 && !batch.running) return '';

  const stateText = batch.running
    ? fmtTemplate(t.batchRunning, { done: batch.completed, total: batch.total })
    : batch.cancelled
      ? fmtTemplate(t.batchCancelled, { done: batch.completed, total: batch.total })
      : fmtTemplate(t.batchDone, { done: batch.completed, total: batch.total });

  const rowsHtml = batch.items
    .map((it) => {
      const isDone = it.status === 'done';
      const meta = isDone && it.verdictStatus ? (STATUS_META[it.verdictStatus] || STATUS_META.inconclusive) : null;
      const badgeCls = meta
        ? meta.cls
        : it.status === 'running'
          ? 'tone-accent'
          : it.status === 'failed'
            ? 'tone-danger'
            : 'tone-neutral';
      const glyph = meta ? meta.glyph : it.status === 'running' ? '•' : it.status === 'failed' ? '!' : '·';
      const isSel = selectedRecordId && it.recordId === selectedRecordId ? ' is-selected' : '';
      const scoreVal = finiteNum(it.probability) ?? finiteNum(it.support);
      const scoreTxt = scoreVal !== null ? fmtPct(scoreVal, 0) : (it.status === 'running' ? '…' : it.status === 'failed' ? t.batchFailed : '—');
      const resultTxt = it.predictedName || (it.status === 'failed' ? (it.error || t.batchFailed) : it.status === 'running' ? t.phaseProbing : t.batchQueued);
      const subParts = [];
      if (it.thinkingTokens > 0) subParts.push(`${it.thinkingTokens}t`);
      if (it.durationMs) subParts.push(fmtDuration(it.durationMs));
      const clickAttr = it.recordId ? ` data-action="select-history" data-id="${esc(it.recordId)}" role="button" tabindex="0"` : '';
      const metaHtml = it.status === 'running' && it.startedAt
        ? `<span class="batch-meta mono mc-live-time" data-started-at="${esc(String(it.startedAt))}">${esc(fmtElapsedSeconds(it.startedAt))}</span>`
        : subParts.length
          ? `<span class="batch-meta mono">${esc(subParts.join(' · '))}</span>`
          : '';

      return `
        <div class="batch-row${isSel}${it.recordId ? ' is-clickable' : ''}"${clickAttr}>
          <span class="hist-badge ${badgeCls}">${esc(glyph)}</span>
          <span class="batch-model mono">${esc(it.modelLabel || it.model || '—')}</span>
          ${it.effort ? `<span class="effort-pill">${esc(it.effort)}</span>` : '<span class="effort-pill is-muted">—</span>'}
          <span class="batch-pred">→ ${esc(resultTxt)}</span>
          <span class="batch-score mono">${esc(scoreTxt)}</span>
          ${metaHtml}
        </div>
      `;
    })
    .join('');

  return `
    <section class="card batch-card" aria-live="polite">
      <div class="section-head">
        <span class="section-title">${esc(t.batchTitle)}</span>
        <span class="pill ${batch.running ? 'tone-accent' : 'tone-neutral'}">${esc(stateText)}</span>
      </div>
      <div class="batch-list">${rowsHtml}</div>
    </section>
  `;
}

export function renderModelRowRightHtml({
  state = 'idle',
  runningLabel = '',
  startedAt = 0,
  nowMs = Date.now(),
  metricText = '—',
  metricCls = '',
  entryKey = '',
  disabled = false,
  icons = {},
  t = {},
} = {}) {
  if (state === 'running') {
    const ts = Number(startedAt);
    const tsAttr = Number.isFinite(ts) && ts > 0 ? String(ts) : '';
    const label = runningLabel || t.rowRunningShort || 'Checking';
    return `<span class="mc-row-status is-running" role="status" aria-live="polite"><span class="spin-ic">${icons.statusRun || ''}</span><span class="mc-row-status-lbl">${esc(label)}</span><span class="mc-status-sep" aria-hidden="true">·</span><span class="mc-live-time" data-started-at="${esc(tsAttr)}">${esc(fmtElapsedSeconds(startedAt, nowMs))}</span></span><button type="button" class="mc-row-run is-stop" data-action="cancel-run" title="${esc(t.stopRowTip || '')}" aria-label="${esc(t.stopRowTip || '')}">${icons.stop || ''}</button>`;
  }
  if (state === 'queued') {
    return `<span class="mc-row-status is-queued"><span>${esc(t.batchQueued || 'Queued')}</span></span><button type="button" class="mc-row-run" data-action="run-entry" data-key="${esc(entryKey)}" title="${esc(t.runRowTip || '')}" aria-label="${esc(t.runRowTip || '')}" disabled>${icons.play || ''}</button>`;
  }
  return `<span class="mc-row-metric${metricCls}">${esc(metricText)}</span><button type="button" class="mc-row-run" data-action="run-entry" data-key="${esc(entryKey)}" title="${esc(t.runRowTip || '')}" aria-label="${esc(t.runRowTip || '')}"${disabled ? ' disabled' : ''}>${icons.play || ''}</button>`;
}

export function renderInspectorActionCtaHtml({
  state = 'idle',
  runningLabel = '',
  startedAt = 0,
  nowMs = Date.now(),
  entryKey = '',
  disabled = false,
  icons = {},
  t = {},
} = {}) {
  if (state === 'running') {
    const ts = Number(startedAt);
    const tsAttr = Number.isFinite(ts) && ts > 0 ? String(ts) : '';
    const label = runningLabel || t.rowRunningShort || 'Checking';
    return `<button type="button" class="mc-btn mc-btn-running" style="flex:1" data-action="cancel-run" title="${esc(t.stopRowTip || '')}" aria-label="${esc(t.stopRowTip || '')}"><span class="mc-run-default"><span class="spin-ic">${icons.statusRun || ''}</span><span>${esc(label)}</span><span class="mc-btn-sep" aria-hidden="true">·</span><span class="mc-btn-time mc-live-time" data-started-at="${esc(tsAttr)}">${esc(fmtElapsedSeconds(startedAt, nowMs))}</span></span><span class="mc-run-hover">${icons.stop || ''}<span>${esc(t.stopRun || 'Stop')}</span></span></button>`;
  }
  if (state === 'queued') {
    return `<button type="button" class="mc-btn mc-btn-secondary" style="flex:1" data-action="cancel-run" title="${esc(t.stopRowTip || '')}" aria-label="${esc(t.stopRowTip || '')}">${icons.statusQueue || ''}<span>${esc(t.batchQueued || 'Queued')}</span></button>`;
  }
  return `<button type="button" class="mc-btn mc-btn-primary" data-action="run-entry" data-key="${esc(entryKey)}"${disabled ? ' disabled' : ''}>${icons.play || ''}<span>${esc(t.runRowTip || '')}</span></button>`;
}

export function renderProgressStripHtml(progress, t, elapsedMs = 0) {
  if (!progress || progress.phase === 'idle') return '';
  const phaseMap = {
    loading_bank: t.phaseLoadingBank,
    downloading_bank: t.phaseDownloadingBank,
    updating_bank: t.phaseUpdatingBank,
    probing: t.phaseProbing,
  };
  const label = phaseMap[progress.phase] || progress.message || t.phaseProbing;
  return `
    <div class="inline-progress" role="status" aria-live="polite">
      <span class="pulse-dot" aria-hidden="true"></span>
      <span class="progress-label">${esc(label)}</span>
      <span class="progress-time">${esc(fmtDuration(elapsedMs))}</span>
    </div>
  `;
}

export function filterHistoryForModel(history = [], subId = '', accountLabel = '', modelId = '') {
  if (!Array.isArray(history) || !modelId) return [];
  const acctNorm = String(accountLabel || '').trim().toLowerCase();
  const ordered = [...history].sort((a, b) => (Number(b?.at) || 0) - (Number(a?.at) || 0));
  const out = [];
  for (const r of ordered) {
    if (!r || r.channel === 'api') continue;
    if (subId && r.agent && r.agent !== subId) continue;
    const rAcct = String(r.account || '').trim().toLowerCase();
    if (acctNorm && rAcct && rAcct !== acctNorm) continue;
    const rawExp = String(r.verdict?.expectedModel || '').trim().toLowerCase();
    if (!rawExp) continue;
    if (modelMatchesExpected(modelId, rawExp)) out.push(r);
  }
  return out;
}

export function filterHistoryRuns(history = [], { agent = 'all', status = 'all' } = {}) {
  const list = Array.isArray(history) ? history : [];
  const ordered = [...list].sort((a, b) => (Number(b?.at) || 0) - (Number(a?.at) || 0));
  return ordered.filter((r) => {
    if (!r) return false;
    if (agent && agent !== 'all') {
      if (agent === 'other') {
        if (r.channel !== 'api' && r.channel !== 'manual' && r.agent) return false;
      } else if (r.channel === 'api' || r.agent !== agent) {
        return false;
      }
    }
    if (status && status !== 'all') {
      const st = r.verdict?.status || 'inconclusive';
      if (status === 'downgraded') {
        if (st !== 'downgraded' && st !== 'mismatched') return false;
      } else if (st !== status) {
        return false;
      }
    }
    return true;
  });
}

export function renderMiniModelStripHtml(modelRecords = [], selectedRecordId = null, t = {}, lang = 'en') {
  const list = Array.isArray(modelRecords) ? modelRecords : [];
  const maxTiles = 20;
  const ordered = list.slice(0, maxTiles).reverse();
  const padCount = Math.max(0, maxTiles - ordered.length);
  const stats = computeHistoryStats(list);
  const tiles = [];
  for (let i = 0; i < padCount; i++) {
    tiles.push('<span class="mini-tile tile-empty" aria-hidden="true"></span>');
  }
  for (const r of ordered) {
    const st = r?.verdict?.status || 'inconclusive';
    const cls =
      st === 'verified'
        ? 'tile-success'
        : st === 'downgraded' || st === 'mismatched'
          ? 'tile-danger'
          : st === 'mixed'
            ? 'tile-warning'
            : 'tile-neutral';
    const isSel = selectedRecordId && r.id === selectedRecordId ? ' is-selected' : '';
    const effTxt = r.effort ? ` [${r.effort}]` : '';
    const tip = `${fmtTime(r.at, lang)} · ${r.verdict?.expectedModel || '—'}${effTxt} → ${r.verdict?.predictedName || r.verdict?.predictedModel || '—'} (${formatPrimaryMetricText(r.verdict)})`;
    tiles.push(
      `<button type="button" class="mini-tile ${cls}${isSel}" data-action="inspect-model-run" data-record-id="${esc(r.id)}" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`
    );
  }
  const latestId = list[0]?.id || null;
  const showBack = Boolean(selectedRecordId && latestId && selectedRecordId !== latestId);
  return `
    <div class="mini-strip-wrap">
      <div class="mini-strip-head">
        <span class="mini-strip-label">${esc(t.inspectorHistoryLabel || 'Recent runs')}</span>
        <span class="mini-strip-meta">
          <span class="mono">${esc(stats.total ? `${fmtPct(stats.passRate, 0)} · ${stats.total}` : '0')}</span>
          ${showBack ? `<button type="button" class="btn-link" data-action="inspect-model-latest">${esc(t.backToLatest || 'Latest')}</button>` : ''}
        </span>
      </div>
      <div class="mini-strip" role="list">${tiles.join('')}</div>
    </div>
  `;
}

export function renderVerdictDetailBodyHtml(record, t = {}, { lang = 'en' } = {}) {
  if (!record || !record.verdict) return '';
  const v = record.verdict;
  const meta = STATUS_META[v.status] || STATUS_META.inconclusive;
  const statusLabel = t[meta.key] || t.statusInconclusive;
  const reasonText = REASON_KEY[v.reasonCode] ? t[REASON_KEY[v.reasonCode]] : v.detail;
  const candidates = Array.isArray(v.topCandidates) ? v.topCandidates : [];
  const prob = finiteNum(v.probability);
  const supp = finiteNum(v.support);
  const thresh = finiteNum(v.threshold);
  const isProbMode = prob !== null;
  const hasShare = candidates.some((c) => finiteNum(c.relativeShare) !== null);
  const scoreValues = candidates.map((c) => finiteNum(c.score) ?? 0);
  const minScore = scoreValues.length ? Math.min(...scoreValues) : 0;
  const maxScore = scoreValues.length ? Math.max(...scoreValues) : 1;
  const span = Math.max(maxScore - minScore, 1e-6);

  const metricLabel = isProbMode ? t.confidenceLabel : t.supportLabel;
  const metricValue = isProbMode ? fmtPct(prob) : supp !== null ? fmtPct(supp) : '—';
  const threshValue = thresh !== null ? fmtPct(thresh, 0) : '—';
  const thinkingTok = sumThinkingTokens(record.samples);

  const barsHtml = candidates
    .map((c, idx) => {
      const cProb = finiteNum(c.probability);
      const cShare = finiteNum(c.relativeShare);
      const barPct = isProbMode && cProb !== null
        ? Math.max(2, Math.min(100, Math.round(cProb * 100)))
        : hasShare && cShare !== null
          ? Math.max(2, Math.min(100, Math.round(cShare * 100)))
          : Math.max(8, Math.min(100, Math.round((((finiteNum(c.score) ?? 0) - minScore) / span) * 88 + 12)));
      const valText = isProbMode && cProb !== null
        ? fmtPct(cProb)
        : hasShare && cShare !== null
          ? fmtPct(cShare)
          : fmtScore(c.score);
      const barCls =
        idx === 0 && v.status === 'verified'
          ? 'bar-success'
          : idx === 0 && (v.status === 'downgraded' || v.status === 'mismatched')
            ? 'bar-danger'
            : c.isExpected
              ? 'bar-accent'
              : 'bar-muted';
      return `
        <div class="cand-row">
          <div class="cand-meta">
            <span class="cand-name">${esc(c.displayName || c.model)}${c.isExpected ? ' <span class="mini-tag">' + esc(t.expectedShort) + '</span>' : ''}</span>
            <span class="cand-val">${esc(valText)}</span>
          </div>
          <div class="cand-track"><div class="cand-fill ${barCls}" style="width:${barPct}%"></div></div>
        </div>
      `;
    })
    .join('');

  const samplesHtml = (Array.isArray(record.samples) ? record.samples : [])
    .map((s) => {
      const tone = s.state === 'complete' ? 'tone-success' : s.state === 'failed' ? 'tone-danger' : 'tone-neutral';
      const th = Number(s?.usage?.thinkingTokens) || 0;
      return `
        <div class="diag-row">
          <span class="sample-dot ${tone}"></span>
          <span class="diag-id">#${s.index + 1}</span>
          <span class="diag-count">${esc(`${s.parsedCount}/${s.expectedCount}`)}</span>
          <span class="diag-time">${esc(fmtDuration(s.durationMs))}</span>
          <span class="diag-tok">${esc(fmtTokens(s.usage))}${th > 0 ? ` · ${th} think` : ''}</span>
          ${s.error ? `<span class="diag-err">${esc(s.error)}</span>` : ''}
        </div>
      `;
    })
    .join('');

  return `
    <div class="verdict-banner ${meta.cls}">
      <span class="verdict-glyph" aria-hidden="true">${esc(meta.glyph)}</span>
      <div class="verdict-banner-body">
        <div class="verdict-status">${esc(statusLabel)}</div>
        <div class="verdict-detail">${esc(reasonText)}</div>
      </div>
      <span class="verdict-engine-pill">${esc(record.engine)}</span>
    </div>

    <div class="mc-props">
      <span class="mc-prop-k">${esc(t.propDeclared || t.expectedShort)}</span>
      <span class="mc-prop-v mono">${esc(v.expectedModel || '—')}${record.effort ? ` <span class="effort-pill">${esc(record.effort)}</span>` : ''}</span>
      <span class="mc-prop-k">${esc(t.propAttributed || t.predictedShort)}</span>
      <span class="mc-prop-v">${esc(v.predictedName || v.predictedModel || '—')}${v.predictedFamily ? ` <span class="mc-prop-sub">${esc(v.predictedFamily)}</span>` : ''}</span>
      <span class="mc-prop-k">${esc(t.propScoreGate || metricLabel)}</span>
      <span class="mc-prop-v">${esc(`${metricValue} / ${threshValue}`)}</span>
      ${thinkingTok > 0 ? `<span class="mc-prop-k">${esc(t.propThinking || t.thinkingLabel)}</span><span class="mc-prop-v">${esc(`${thinkingTok} tok`)}</span>` : ''}
      <span class="mc-prop-k">${esc(t.propRuntime || t.durationLabel)}</span>
      <span class="mc-prop-v mono">${esc(record.durationMs ? `${fmtDuration(record.durationMs)} · ${record.engine}` : record.engine)}</span>
      ${record.account ? `<span class="mc-prop-k">${esc(record.channel === 'api' ? (t.propEndpoint || t.propAccount || t.accountLabel) : (t.propAccount || t.accountLabel))}</span><span class="mc-prop-v" title="${esc(record.account)}">${esc(record.account)}</span>` : ''}
      ${record.at ? `<span class="mc-prop-k">${esc(t.propTime || t.colTime)}</span><span class="mc-prop-v">${esc(fmtTime(record.at, lang))}</span>` : ''}
    </div>

    ${candidates.length > 0 ? `<div class="cand-section"><div class="sub-head">${esc(isProbMode ? t.topCandidatesTitle : t.relativeScoreNote)}</div>${barsHtml}</div>` : ''}

    ${record.engine === 'traceone' && record.effort && record.effort !== 'low' ? `<div class="subtle-note">${esc(t.traceOneEffortNote)}</div>` : ''}

    ${samplesHtml ? `
      <details class="diag-details">
        <summary>${esc(t.diagnosticsTitle)}</summary>
        <div class="diag-list">${samplesHtml}</div>
      </details>
    ` : ''}
  `;
}

export function renderMethodologyHtml(t = {}, engines = {}) {
  const routeCount = Number(engines?.traceone?.totalRoutes) || 17;
  const dubiasCount = Number(engines?.dubias?.modelCount) || 0;
  const dubiasMeta = fmtTemplate(t.methodDubiasMeta || '', { count: dubiasCount });
  const dubiasLabel = dubiasCount > 0 ? `${dubiasMeta} (${dubiasCount})` : dubiasMeta;
  const traceOneMeta = fmtTemplate(t.methodTraceOneMeta || '', { count: routeCount });

  const rules = [
    { cls: 'is-pass', title: t.methodRulePassTitle, desc: t.methodRulePassDesc },
    { cls: 'is-fail', title: t.methodRuleFailTitle, desc: t.methodRuleFailDesc },
    { cls: 'is-warn', title: t.methodRuleMixedTitle, desc: t.methodRuleMixedDesc },
    { cls: 'is-none', title: t.methodRuleIncTitle, desc: t.methodRuleIncDesc },
  ];

  return `
    <div class="method-grid">
      <section class="mc-card">
        <h2 class="mc-card-title">${esc(t.methodCoreTitle)}</h2>
        <p class="mc-card-desc">${esc(t.methodCoreBody)}</p>
      </section>

      <section class="mc-card">
        <h2 class="mc-card-title">${esc(t.methodEnginesTitle)}</h2>
        <div class="mc-engine-block">
          <div class="mc-engine-head">
            <span class="mc-engine-name">${esc(t.methodTraceOneTitle)}</span>
            <span class="mc-meta-pill">${esc(traceOneMeta)}</span>
          </div>
          <p class="mc-card-desc">${esc(t.methodTraceOneBody)}</p>
        </div>
        <div class="mc-engine-block">
          <div class="mc-engine-head">
            <span class="mc-engine-name">${esc(t.methodDubiasTitle)}</span>
            <span class="mc-meta-pill">${esc(dubiasLabel)}</span>
          </div>
          <p class="mc-card-desc">${esc(t.methodDubiasBody)}</p>
        </div>
        <div class="mc-props mc-props-compact">
          <span class="mc-prop-k">${esc(t.methodRoutingLabel)}</span>
          <span class="mc-prop-v is-wrap">${esc(t.methodRoutingBody)}</span>
        </div>
      </section>

      <section class="mc-card">
        <h2 class="mc-card-title">${esc(t.methodVerdictsTitle)}</h2>
        <div class="mc-rule-list">
          ${rules.map((r) => `
            <div class="mc-rule-row">
              <span class="mc-rule-dot ${r.cls}" aria-hidden="true"></span>
              <div class="mc-rule-body">
                <div class="mc-rule-title">${esc(r.title)}</div>
                <div class="mc-rule-desc">${esc(r.desc)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </section>

      <section class="mc-card">
        <h2 class="mc-card-title">${esc(t.methodPrivacyTitle)}</h2>
        <p class="mc-card-desc">${esc(t.methodPrivacyBody)}</p>
      </section>
    </div>
  `;
}

export function renderVerdictCardHtml(record, t, { lang = 'en', isHistorical = false } = {}) {
  if (!record || !record.verdict) {
    return `
      <section class="card verdict-card verdict-empty">
        <div class="section-head">
          <span class="section-title">${esc(t.verdictTitle)}</span>
        </div>
        <div class="empty-state">${esc(t.verdictEmpty)}</div>
      </section>
    `;
  }

  return `
    <section class="card verdict-card">
      <div class="section-head">
        <span class="section-title">${esc(isHistorical ? t.inspectingHistory : t.verdictTitle)}</span>
        <div class="head-actions">
          ${isHistorical ? `<button type="button" class="btn-link" data-action="back-latest">${esc(t.backToLatest)}</button>` : ''}
          <button type="button" class="btn-ghost" data-action="copy-summary" data-record-id="${esc(record.id || '')}">${esc(t.copySummary)}</button>
        </div>
      </div>
      ${renderVerdictDetailBodyHtml(record, t, { lang })}
    </section>
  `;
}

export function renderHistoryCardHtml(history = [], selectedId = null, t = {}, lang = 'en') {
  const stats = computeHistoryStats(history);
  const maxTiles = 40;
  const tiles = [];
  const ordered = [...history].slice(0, maxTiles).reverse();
  const padCount = Math.max(0, maxTiles - ordered.length);
  for (let i = 0; i < padCount; i++) {
    tiles.push('<span class="heat-tile tile-empty" aria-hidden="true"></span>');
  }
  for (const r of ordered) {
    const st = r?.verdict?.status || 'inconclusive';
    const cls =
      st === 'verified'
        ? 'tile-success'
        : st === 'downgraded' || st === 'mismatched'
          ? 'tile-danger'
          : st === 'mixed'
            ? 'tile-warning'
            : 'tile-neutral';
    const isSel = selectedId && r.id === selectedId ? ' is-selected' : '';
    const effTxt = r.effort ? ` [${r.effort}]` : '';
    const tip = `${fmtTime(r.at, lang)} · ${r.verdict?.expectedModel || '—'}${effTxt} → ${r.verdict?.predictedName || r.verdict?.predictedModel || '—'} (${formatPrimaryMetricText(r.verdict)})`;
    tiles.push(
      `<button type="button" class="heat-tile ${cls}${isSel}" data-action="select-history" data-id="${esc(r.id)}" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`
    );
  }

  const rowsHtml = history
    .slice(0, 12)
    .map((r) => {
      const v = r.verdict || {};
      const meta = STATUS_META[v.status] || STATUS_META.inconclusive;
      const isSel = selectedId && r.id === selectedId ? ' is-selected' : '';
      const scoreTxt = formatPrimaryMetricText(v);
      const thinkingTok = sumThinkingTokens(r.samples);
      const subParts = [r.account || r.engine];
      if (thinkingTok > 0) subParts.push(`${thinkingTok} think`);
      if (r.durationMs) subParts.push(fmtDuration(r.durationMs));
      subParts.push(fmtTime(r.at, lang));

      return `
        <div class="hist-row${isSel}" data-action="select-history" data-id="${esc(r.id)}" role="button" tabindex="0">
          <span class="hist-badge ${meta.cls}">${esc(meta.glyph)}</span>
          <div class="hist-body">
            <div class="hist-top">
              <span class="hist-model">${esc(v.expectedModel || '—')}</span>
              ${r.effort ? `<span class="effort-pill">${esc(r.effort)}</span>` : ''}
              <span class="hist-arrow">→</span>
              <span class="hist-pred">${esc(v.predictedName || v.predictedModel || '—')}</span>
            </div>
            <div class="hist-sub">${esc(subParts.join(' · '))}</div>
          </div>
          <span class="hist-score mono">${esc(scoreTxt)}</span>
          <button type="button" class="btn-icon hist-del" data-action="delete-history" data-id="${esc(r.id)}" title="${esc(t.deleteItem)}" aria-label="${esc(t.deleteItem)}">×</button>
        </div>
      `;
    })
    .join('');

  return `
    <section class="card history-card">
      <div class="section-head">
        <span class="section-title">${esc(t.historyTitle)}</span>
        ${history.length > 0 ? `<button type="button" class="btn-link" data-action="clear-history">${esc(t.clearHistory)}</button>` : ''}
      </div>

      <div class="kpi-strip">
        <div class="kpi-cell">
          <span class="kpi-label">${esc(t.passRate)}</span>
          <span class="kpi-val tone-success-fg">${esc(stats.total ? fmtPct(stats.passRate, 0) : '—')}</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">${esc(t.downgradeRate)}</span>
          <span class="kpi-val tone-danger-fg">${esc(stats.total ? fmtPct(stats.downgradeRate, 0) : '—')}</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">${esc(t.mixedRate)}</span>
          <span class="kpi-val tone-warning-fg">${esc(stats.total ? fmtPct(stats.mixedRate, 0) : '—')}</span>
        </div>
        <div class="kpi-cell">
          <span class="kpi-label">${esc(t.totalRuns)}</span>
          <span class="kpi-val">${esc(String(stats.total))}</span>
        </div>
      </div>

      <div class="heatmap" role="list">${tiles.join('')}</div>

      ${history.length === 0 ? `<div class="empty-state compact">${esc(t.historyEmpty)}</div>` : `<div class="hist-list">${rowsHtml}</div>`}
    </section>
  `;
}
