import assert from 'node:assert/strict';
import { test } from 'node:test';
import { esc, fmtDuration, fmtElapsedSeconds, fmtPct, fmtRelativeAge, formatPlanLabel } from '../view/format.js';
import { STRINGS, tFor } from '../view/i18n.js';
import {
  buildLatestModelStatusMap,
  computeHealthPulse,
  computeHistoryStats,
  filterHistoryForModel,
  filterHistoryRuns,
  filterModelEntries,
  renderBatchMatrixHtml,
  renderHistoryCardHtml,
  renderInspectorActionCtaHtml,
  renderMethodologyHtml,
  renderMiniModelStripHtml,
  renderModelRowRightHtml,
  renderVerdictCardHtml,
} from '../view/renderers.js';

test('EN and zh-CN i18n dictionaries have identical key sets', () => {
  assert.deepEqual(Object.keys(STRINGS.en).sort(), Object.keys(STRINGS['zh-CN']).sort());
});

test('renderers show Support % (never 0.0%), effort pills, thinking tokens, and compact 40-tile heatmap', () => {
  const t = tFor('zh-CN');
  assert.equal(esc('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;');
  assert.equal(fmtPct(0.968), '96.8%');
  assert.equal(fmtDuration(1500), '1.5s');

  const history = [
    {
      id: '1',
      at: 1000,
      engine: 'traceone',
      channel: 'cli',
      effort: 'high',
      account: 'user@example.com',
      durationMs: 17000,
      verdict: {
        status: 'verified',
        expectedModel: 'gemini-4-neon',
        predictedName: 'Gemini 4 Neon',
        probability: null,
        support: 0.968,
        threshold: 0.73,
        usedOutputs: 1,
        totalOutputs: 1,
        topCandidates: [{ model: 'gemini-4-neon-low', displayName: 'Gemini 4 Neon', probability: null, relativeShare: 0.85, score: 2.5, isExpected: true }],
      },
      samples: [{ index: 0, state: 'complete', parsedCount: 48, expectedCount: 48, usage: { inputTokens: 19000, outputTokens: 3000, thinkingTokens: 2500 } }],
    },
    {
      id: '2',
      at: 2000,
      engine: 'dubias',
      channel: 'cli',
      effort: 'low',
      verdict: { status: 'downgraded', expectedModel: 'gpt-6.2-astra', predictedName: 'GPT-5.6 Luna', probability: 0.9, threshold: 0.8, usedOutputs: 3, totalOutputs: 3, topCandidates: [] },
    },
  ];

  const stats = computeHistoryStats(history);
  assert.equal(stats.total, 2);
  assert.equal(stats.verified, 1);
  assert.equal(stats.downgraded, 1);

  const verdictHtml = renderVerdictCardHtml(history[0], t, { lang: 'zh-CN' });
  assert.ok(verdictHtml.includes('96.8%'));
  assert.ok(!verdictHtml.includes('0.0%'));
  assert.ok(verdictHtml.includes('high'));
  assert.ok(verdictHtml.includes('2500'));
  assert.ok(!verdictHtml.includes('(Low)'));
  assert.ok(verdictHtml.includes('subtle-note'));

  const lowTraceOneHtml = renderVerdictCardHtml({ ...history[0], effort: 'low' }, t, { lang: 'zh-CN' });
  assert.ok(!lowTraceOneHtml.includes('subtle-note'));

  const histHtml = renderHistoryCardHtml(history, '1', t, 'zh-CN');
  assert.equal((histHtml.match(/class="heat-tile /g) || []).length, 40);
  assert.ok(histHtml.includes('class="effort-pill">high</span>'));
  assert.ok(histHtml.includes('96.8%'));

  const batchHtml = renderBatchMatrixHtml({
    running: true,
    completed: 1,
    total: 2,
    items: [
      { index: 0, model: 'gemini-4-neon', modelLabel: 'Gemini 4 Neon', effort: 'low', status: 'done', recordId: '1', verdictStatus: 'verified', predictedName: 'Gemini 4 Neon', probability: null, support: 0.968, thinkingTokens: 1200, durationMs: 12000 },
      { index: 1, model: 'gemini-4-neon', modelLabel: 'Gemini 4 Neon', effort: 'high', status: 'running', recordId: null },
    ],
  }, '1', t);
  assert.ok(batchHtml.includes('97%'));
  assert.ok(batchHtml.includes('1200t'));
  assert.ok(batchHtml.includes('class="effort-pill">high</span>'));
});

test('fmtRelativeAge and formatPlanLabel format compact telemetry labels cleanly', () => {
  const now = 1_700_000_000_000;
  assert.equal(fmtRelativeAge(null, now), '');
  assert.equal(fmtRelativeAge(now - 20_000, now), '<1m');
  assert.equal(fmtRelativeAge(now - 5 * 60_000, now), '5m');
  assert.equal(fmtRelativeAge(now - 3 * 3_600_000, now), '3h');
  assert.equal(fmtRelativeAge(now - 4 * 86_400_000, now), '4d');

  assert.equal(formatPlanLabel(''), '');
  assert.equal(formatPlanLabel('prolite'), 'Pro Lite');
  assert.equal(formatPlanLabel('ProLite'), 'Pro Lite');
  assert.equal(formatPlanLabel('claude_max'), 'Claude Max');
  assert.equal(formatPlanLabel('team-pro'), 'Team Pro');
});

test('buildLatestModelStatusMap handles exact/suffix/alias matches, account isolation, and newest-first order', () => {
  const now = 1_700_000_000_000;
  const history = [
    {
      id: 'older-pass',
      at: now - 3 * 3_600_000,
      channel: 'cli',
      agent: 'codex',
      account: 'alpha@example.com',
      effort: 'low',
      verdict: { status: 'verified', expectedModel: 'gpt-6.3-astra', probability: null, support: 0.91 },
    },
    {
      id: 'newer-warn',
      at: now - 2 * 60_000,
      channel: 'cli',
      agent: 'codex',
      account: 'alpha@example.com',
      effort: 'high',
      verdict: { status: 'mixed', expectedModel: 'gpt-6.3-astra-high', probability: null, support: 0.64 },
    },
    {
      id: 'other-account-fail',
      at: now - 60_000,
      channel: 'cli',
      agent: 'codex',
      account: 'beta@example.com',
      effort: 'low',
      verdict: { status: 'downgraded', expectedModel: 'gpt-6.3-astra', probability: 0.18, support: null },
    },
    {
      id: 'api-ignored',
      at: now - 30_000,
      channel: 'api',
      agent: 'codex',
      account: 'relay.example.com',
      effort: 'low',
      verdict: { status: 'mismatched', expectedModel: 'gpt-6.2-sol', probability: 0.05, support: null },
    },
    {
      id: 'claude-opus-run',
      at: now - 10 * 60_000,
      channel: 'cli',
      agent: 'claude',
      account: 'ops@example.com',
      effort: 'low',
      verdict: { status: 'verified', expectedModel: 'claude-opus-4-6', probability: 0.94, support: null },
    },
  ];

  const codexMap = buildLatestModelStatusMap(
    history,
    'codex',
    'alpha@example.com',
    [{ id: 'gpt-6.3-astra' }, { id: 'gpt-6.2-sol' }],
    now
  );
  assert.deepEqual(codexMap.get('gpt-6.3-astra'), {
    status: 'warn',
    scoreText: '64%',
    ageText: '2m',
    effort: 'high',
    recordId: 'newer-warn',
  });
  assert.equal(codexMap.get('gpt-6.2-sol'), undefined);

  const betaMap = buildLatestModelStatusMap(
    history,
    'codex',
    'beta@example.com',
    [{ id: 'gpt-6.3-astra' }],
    now
  );
  assert.equal(betaMap.get('gpt-6.3-astra')?.status, 'fail');
  assert.equal(betaMap.get('gpt-6.3-astra')?.scoreText, '18%');

  const claudeMap = buildLatestModelStatusMap(
    history,
    'claude',
    'ops@example.com',
    [{ id: 'opus' }, { id: 'sonnet' }],
    now
  );
  assert.deepEqual(claudeMap.get('opus'), {
    status: 'pass',
    scoreText: '94%',
    ageText: '10m',
    effort: 'low',
    recordId: 'claude-opus-run',
  });
  assert.equal(claudeMap.get('sonnet'), undefined);
});

test('filterHistoryForModel, filterHistoryRuns, and renderMiniModelStripHtml power Checks and Runs views', () => {
  const history = [
    { id: 'c1', at: 1000, channel: 'cli', agent: 'codex', account: 'a@example.com', effort: 'low', verdict: { status: 'verified', expectedModel: 'gpt-6.3-astra', support: 0.9 } },
    { id: 'c2', at: 3000, channel: 'cli', agent: 'codex', account: 'a@example.com', effort: 'high', verdict: { status: 'mismatched', expectedModel: 'gpt-6.3-astra-high', probability: 0.2 } },
    { id: 'c3', at: 4000, channel: 'cli', agent: 'codex', account: 'b@example.com', effort: 'low', verdict: { status: 'verified', expectedModel: 'gpt-6.3-astra', support: 0.99 } },
    { id: 'a1', at: 2000, channel: 'cli', agent: 'claude', account: 'k@example.com', effort: 'low', verdict: { status: 'verified', expectedModel: 'claude-opus-4-6', probability: 0.95 } },
    { id: 'api1', at: 5000, channel: 'api', agent: null, account: 'relay.example.com', effort: 'low', verdict: { status: 'mixed', expectedModel: 'gpt-6.3-astra', probability: 0.55 } },
  ];

  const aAstra = filterHistoryForModel(history, 'codex', 'a@example.com', 'gpt-6.3-astra');
  assert.deepEqual(aAstra.map((r) => r.id), ['c2', 'c1']);

  const kOpus = filterHistoryForModel(history, 'claude', 'k@example.com', 'opus');
  assert.deepEqual(kOpus.map((r) => r.id), ['a1']);

  assert.deepEqual(filterHistoryRuns(history, { agent: 'codex', status: 'downgraded' }).map((r) => r.id), ['c2']);
  assert.deepEqual(filterHistoryRuns(history, { agent: 'other', status: 'all' }).map((r) => r.id), ['api1']);
  assert.deepEqual(filterHistoryRuns(history, { agent: 'all', status: 'verified' }).map((r) => r.id), ['c3', 'a1', 'c1']);

  const t = tFor('en');
  const stripHtml = renderMiniModelStripHtml(aAstra, 'c1', t, 'en');
  assert.equal((stripHtml.match(/class="mini-tile /g) || []).length, 20);
  assert.ok(stripHtml.includes('50% · 2'));
  assert.ok(stripHtml.includes('data-action="inspect-model-run"'));
  assert.ok(stripHtml.includes('data-action="inspect-model-latest"'));
});

test('filterModelEntries and computeHealthPulse support FilterBar search and 4px Health Pulse', () => {
  const entries = [
    { subId: 'codex', subName: 'Codex', model: { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' }, latestStatus: 'pass' },
    { subId: 'codex', subName: 'Codex', model: { id: 'gpt-6-sol', label: 'GPT-6-Sol' }, latestStatus: 'fail' },
    { subId: 'agy', subName: 'Antigravity', model: { id: 'gemini-4-carbon', label: 'Gemini Carbon' }, latestStatus: 'warn' },
    { subId: 'claude', subName: 'Claude', model: { id: 'haiku', label: 'Haiku' }, latestStatus: 'none' },
  ];

  assert.deepEqual(filterModelEntries(entries, { query: 'gemini', status: 'all' }).map((e) => e.model.id), ['gemini-4-carbon']);
  assert.deepEqual(filterModelEntries(entries, { query: 'codex', status: 'issue' }).map((e) => e.model.id), ['gpt-6-sol']);
  assert.deepEqual(filterModelEntries(entries, { query: '', status: 'pass' }).map((e) => e.model.id), ['gpt-6.3-astra']);
  assert.deepEqual(filterModelEntries(entries, { query: '', status: 'none' }).map((e) => e.model.id), ['haiku']);

  assert.deepEqual(computeHealthPulse([]), {
    total: 0, pass: 0, fail: 0, warn: 0, none: 0, passPct: 0, warnPct: 0, failPct: 0, nonePct: 0,
  });
  assert.deepEqual(computeHealthPulse(entries), {
    total: 4, pass: 1, fail: 1, warn: 1, none: 1, passPct: 25, warnPct: 25, failPct: 25, nonePct: 25,
  });
});

test('renderMethodologyHtml renders dual engines, verdict rules, and privacy guarantees in EN and zh-CN', () => {
  const engines = { traceone: { totalRoutes: 17 }, dubias: { modelCount: 84 } };
  const zhHtml = renderMethodologyHtml(tFor('zh-CN'), engines);
  assert.ok(zhHtml.includes('TraceOne'));
  assert.ok(zhHtml.includes('pairs48'));
  assert.ok(zhHtml.includes('17'));
  assert.ok(zhHtml.includes('Dubias'));
  assert.ok(zhHtml.includes('lmfpd-sdk'));
  assert.ok(zhHtml.includes('84'));
  assert.ok(zhHtml.includes('orca.secrets'));
  assert.ok(zhHtml.includes('mc-rule-dot is-pass'));
  assert.ok(zhHtml.includes('mc-rule-dot is-fail'));
  assert.ok(zhHtml.includes('mc-rule-dot is-warn'));
  assert.ok(zhHtml.includes('mc-rule-dot is-none'));

  const enHtml = renderMethodologyHtml(tFor('en'), engines);
  assert.ok(enHtml.includes('TraceOne (pairs48)'));
  assert.ok(enHtml.includes('Dubias (lmfpd-sdk)'));
  assert.ok(enHtml.includes('17 routes'));
  assert.ok(enHtml.includes('out of bank'));
  assert.ok(enHtml.includes('orca.secrets'));
});

test('fmtElapsedSeconds formats active timers safely across edge cases', () => {
  const now = 1_700_000_010_000;
  assert.equal(fmtElapsedSeconds(null, now), '0.0s');
  assert.equal(fmtElapsedSeconds(0, now), '0.0s');
  assert.equal(fmtElapsedSeconds(now - 3450, now), '3.5s');
  assert.equal(fmtElapsedSeconds(now + 5000, now), '0.0s');
});

test('running and queued row/inspector render helpers use calm monochrome styles with live timers', () => {
  const now = 1_700_000_010_000;
  const startedAt = now - 4200;
  const icons = {
    statusRun: '<svg class="mc-spin"></svg>',
    statusQueue: '<svg class="q-ic"></svg>',
    play: '<svg class="p-ic"></svg>',
    stop: '<svg class="s-ic"></svg>',
  };
  const zh = tFor('zh-CN');
  const en = tFor('en');

  const rowRunZh = renderModelRowRightHtml({
    state: 'running',
    startedAt,
    nowMs: now,
    entryKey: 'codex::gpt-6.3-astra',
    icons,
    t: zh,
  });
  assert.ok(rowRunZh.includes('mc-row-status is-running'));
  assert.ok(rowRunZh.includes('mc-spin'));
  assert.ok(rowRunZh.includes('检测中'));
  assert.ok(rowRunZh.includes(`data-started-at="${startedAt}"`));
  assert.ok(rowRunZh.includes('4.2s'));
  assert.ok(rowRunZh.includes('mc-row-run is-stop'));
  assert.ok(!/danger|destructive/.test(rowRunZh));

  const rowRunEn = renderModelRowRightHtml({
    state: 'running',
    startedAt,
    nowMs: now,
    entryKey: 'codex::gpt-6.3-astra',
    icons,
    t: en,
  });
  assert.ok(rowRunEn.includes('Checking'));

  const rowQueuedZh = renderModelRowRightHtml({
    state: 'queued',
    entryKey: 'codex::gpt-6.2-sol',
    icons,
    t: zh,
  });
  assert.ok(rowQueuedZh.includes('mc-row-status is-queued'));
  assert.ok(rowQueuedZh.includes('排队中'));

  const rowIdle = renderModelRowRightHtml({
    state: 'idle',
    metricText: '96% · 2m',
    metricCls: '',
    entryKey: 'codex::gpt-6.3-astra',
    icons,
    t: zh,
  });
  assert.ok(rowIdle.includes('96% · 2m'));
  assert.ok(rowIdle.includes('data-action="run-entry"'));

  const ctaRunZh = renderInspectorActionCtaHtml({
    state: 'running',
    startedAt,
    nowMs: now,
    entryKey: 'codex::gpt-6.3-astra',
    icons,
    t: zh,
  });
  assert.ok(ctaRunZh.includes('mc-btn-running'));
  assert.ok(!ctaRunZh.includes('mc-btn-danger-soft'));
  assert.ok(ctaRunZh.includes('mc-spin'));
  assert.ok(ctaRunZh.includes('检测中'));
  assert.ok(ctaRunZh.includes('4.2s'));
  assert.ok(ctaRunZh.includes('停止检测'));

  const ctaQueuedZh = renderInspectorActionCtaHtml({
    state: 'queued',
    entryKey: 'codex::gpt-6.2-sol',
    icons,
    t: zh,
  });
  assert.ok(ctaQueuedZh.includes('mc-btn-secondary'));
  assert.ok(ctaQueuedZh.includes('排队中'));

  const ctaIdle = renderInspectorActionCtaHtml({
    state: 'idle',
    entryKey: 'codex::gpt-6.3-astra',
    icons,
    t: zh,
  });
  assert.ok(ctaIdle.includes('mc-btn-primary'));
  assert.ok(ctaIdle.includes('检测此模型'));
});

test('renderVerdictCardHtml labels API records with propEndpoint and CLI records with propAccount', () => {
  const apiRec = {
    id: 'api-1',
    at: 3000,
    engine: 'dubias',
    channel: 'api',
    account: 'Local Relay (192.168.1.10:8080)',
    effort: 'low',
    durationMs: 1200,
    verdict: {
      status: 'verified',
      expectedModel: 'gpt-6.2-astra',
      predictedName: 'GPT-6.2 Astra',
      probability: 0.93,
      threshold: 0.8,
      topCandidates: [],
    },
  };
  const cliRec = {
    ...apiRec,
    id: 'cli-1',
    channel: 'cli',
    account: 'user@example.com',
  };

  const en = tFor('en');
  const zh = tFor('zh-CN');
  const apiEn = renderVerdictCardHtml(apiRec, en, { lang: 'en' });
  const apiZh = renderVerdictCardHtml(apiRec, zh, { lang: 'zh-CN' });
  assert.ok(apiEn.includes(`>${en.propEndpoint}<`));
  assert.equal(en.propEndpoint, 'Endpoint');
  assert.ok(apiEn.includes('Local Relay (192.168.1.10:8080)'));
  assert.ok(apiZh.includes(`>${zh.propEndpoint}<`));
  assert.notEqual(zh.propEndpoint, zh.propAccount);
  assert.ok(apiZh.includes('Local Relay (192.168.1.10:8080)'));

  const cliEn = renderVerdictCardHtml(cliRec, en, { lang: 'en' });
  const cliZh = renderVerdictCardHtml(cliRec, zh, { lang: 'zh-CN' });
  assert.ok(cliEn.includes(`>${en.propAccount}<`));
  assert.ok(cliZh.includes(`>${zh.propAccount}<`));
});
