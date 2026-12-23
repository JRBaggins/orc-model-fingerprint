import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  areModelsEquivalent,
  compareModelTier,
  extractEffortFromModelId,
  formatCanonicalModelLabel,
  inferModelFamily,
  isClaudeAlias,
  isModelCovered,
  isOrchestratorModel,
  isPlaceholderModel,
  isValidCliModelId,
  normalizeModelId,
} from '../src/core/model-catalog.mjs';
import {
  evaluateDubiasVerdict,
  evaluateTraceOneVerdict,
  finiteOrNull,
  formatDiagnosticSummary,
} from '../src/core/verdict.mjs';

test('model catalog normalizes canonical labels (no (Low) suffix), Claude aliases, and placeholders', () => {
  assert.equal(normalizeModelId('openai/gpt-6.2-astra@default'), 'gpt-6.2-astra');
  assert.equal(normalizeModelId('anthropic/claude-haiku-4-5-20251001-low'), 'claude-haiku-4.5');
  assert.equal(normalizeModelId('claude-opus-5-5-thinking'), 'claude-opus-5.5');
  assert.equal(normalizeModelId('gemini-4-neon-high'), 'gemini-4-neon');
  assert.equal(normalizeModelId('gemini-3.8-flash-tiered'), 'gemini-3.8-flash');
  assert.equal(normalizeModelId('gemini-pro-orchestrator-argon'), 'gemini-4-argon');
  assert.equal(formatCanonicalModelLabel('gemini-4-neon-low'), 'Gemini 4 Neon');
  assert.equal(formatCanonicalModelLabel('gemini-3.8-flash-tiered'), 'Gemini 3.8 Flash');
  assert.equal(formatCanonicalModelLabel('gemini-pro-orchestrator-argon'), 'Gemini 4 Argon');
  assert.equal(isClaudeAlias('opus'), true);
  assert.equal(isClaudeAlias('gpt-6.3-astra'), false);
  assert.equal(areModelsEquivalent('opus', 'claude-opus-5.5', { engine: 'dubias' }), true);
  assert.equal(isModelCovered('sonnet', ['claude-sonnet-5.5'], { engine: 'dubias' }), true);
  assert.equal(isPlaceholderModel('default'), true);
  assert.equal(isOrchestratorModel('gemini-pro-orchestrator-neon'), true);
  assert.equal(extractEffortFromModelId('gemini-4-neon-xhigh'), 'xhigh');
  assert.equal(isValidCliModelId('claude', 'gpt-6.2-astra'), false);
  assert.equal(isValidCliModelId('claude', 'claude-opus-5.5'), true);
});

test('finiteOrNull never coerces null or empty strings to 0', () => {
  assert.equal(finiteOrNull(null), null);
  assert.equal(finiteOrNull(undefined), null);
  assert.equal(finiteOrNull(''), null);
  assert.equal(finiteOrNull(false), null);
  assert.equal(finiteOrNull(NaN), null);
  assert.equal(finiteOrNull(0), 0);
  assert.equal(finiteOrNull(0.968), 0.968);
});

test('equivalence distinguishes dubias alias vs traceone strict match', () => {
  assert.equal(areModelsEquivalent('gpt-6.1-sol', 'gpt-6-astra', { engine: 'dubias' }), true);
  assert.equal(areModelsEquivalent('gpt-6.1-sol', 'gpt-6-astra', { engine: 'traceone' }), false);
  assert.equal(inferModelFamily('opus'), 'anthropic');
  assert.equal(compareModelTier('gpt-6.2-astra', 'gpt-5.6-luna'), 'lower');
});

test('evaluateDubiasVerdict handles verified, downgraded, mismatched, mixed, out-of-bank, and not_model', () => {
  const bank = ['gpt-6.2-astra', 'gpt-5.6-luna', 'gpt-6-astra', 'claude-opus-5.5'];
  const baseResults = (pred, prob) => [
    { model: pred, display_name: pred, family: inferModelFamily(pred), family_name: 'F', score: 1.2, probability: prob },
    { model: 'gpt-6-astra', display_name: 'GPT-6 Astra', family: 'openai', family_name: 'OpenAI', score: 0.2, probability: 1 - prob },
  ];

  const verified = evaluateDubiasVerdict({
    expectedModel: 'gpt-6.2-astra',
    bankModelIds: bank,
    passThreshold: 0.80,
    analysis: { decision: 'scored', prediction: 'gpt-6.2-astra', probability: 0.91, used_outputs: 3, results: baseResults('gpt-6.2-astra', 0.91) },
  });
  assert.equal(verified.status, 'verified');
  assert.equal(verified.probability, 0.91);

  const downgraded = evaluateDubiasVerdict({
    expectedModel: 'gpt-6.2-astra',
    bankModelIds: bank,
    passThreshold: 0.80,
    analysis: { decision: 'scored', prediction: 'gpt-5.6-luna', probability: 0.88, used_outputs: 3, results: baseResults('gpt-5.6-luna', 0.88) },
  });
  assert.equal(downgraded.status, 'downgraded');

  const outOfBank = evaluateDubiasVerdict({
    expectedModel: 'gpt-6.3-astra',
    bankModelIds: bank,
    passThreshold: 0.80,
    analysis: { decision: 'scored', prediction: 'gpt-6.2-astra', probability: 0.95, used_outputs: 3, results: baseResults('gpt-6.2-astra', 0.95) },
  });
  assert.equal(outOfBank.status, 'inconclusive');
  assert.equal(outOfBank.reasonCode, 'out_of_bank');
});

test('evaluateTraceOneVerdict keeps probability null, strips (Low), and reports real support % in summary', () => {
  const routes = ['gpt-6.3-astra', 'gemini-4-neon-low', 'gpt-5.6-luna'];

  const neon = evaluateTraceOneVerdict({
    expectedModel: 'gemini-4-neon',
    platform: 'antigravity',
    bankModelIds: routes,
    result: {
      label: 'gemini-4-neon-low',
      closed: 'gemini-4-neon-low',
      path: 'legacy',
      used: 48,
      valid: true,
      support: 0.981,
      threshold: 0.2,
      candidates: [{ model: 'gemini-4-neon-low', score: 2.65, relativeShare: 0.85 }],
    },
  });
  assert.equal(neon.status, 'verified');
  assert.equal(neon.probability, null);
  assert.equal(neon.support, 0.981);
  assert.equal(neon.predictedName, 'Gemini 4 Neon');
  assert.equal(neon.topCandidates[0].probability, null);
  assert.equal(neon.topCandidates[0].displayName, 'Gemini 4 Neon');

  const summary = formatDiagnosticSummary({
    engine: 'traceone',
    channel: 'cli',
    effort: 'high',
    verdict: neon,
    samples: [{ usage: { thinkingTokens: 2800 } }],
  });
  assert.match(summary, /Support: 98\.1%/);
  assert.match(summary, /effort=high/);
  assert.match(summary, /Thinking tokens: 2800/);
  assert.ok(!summary.includes('0.0%'));
});
