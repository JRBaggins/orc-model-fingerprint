// Unified verdict evaluator for Dubias and TraceOne fingerprinting outputs.
// Pure module: zero Node built-ins.
import {
  areModelsEquivalent,
  compareModelTier,
  formatCanonicalModelLabel,
  inferModelFamily,
  isModelCovered,
  normalizeModelId,
} from './model-catalog.mjs';

const DUBIAS_BORDERLINE_FLOOR = 0.46;
const TRACEONE_MARGIN_BAND = 0.15;

const SEVERITY_BY_STATUS = {
  verified: 'success',
  downgraded: 'danger',
  mismatched: 'danger',
  mixed: 'warning',
  inconclusive: 'neutral',
};

/**
 * Strictly parses a finite number, preserving null/undefined/empty strings as null
 * (never coercing null to 0 via Number(null)).
 */
export function finiteOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function makeVerdict(fields) {
  const status = fields.status || 'inconclusive';
  return {
    status,
    severity: SEVERITY_BY_STATUS[status] || 'neutral',
    matched: Boolean(fields.matched),
    downgraded: Boolean(fields.downgraded),
    tierRelation: fields.tierRelation || 'unknown',
    expectedModel: fields.expectedModel || '',
    expectedCanonical: fields.expectedCanonical || '',
    expectedCovered: Boolean(fields.expectedCovered),
    predictedModel: fields.predictedModel || '',
    predictedCanonical: fields.predictedCanonical || '',
    predictedName: fields.predictedName || '',
    predictedFamily: fields.predictedFamily || '',
    probability: finiteOrNull(fields.probability),
    support: finiteOrNull(fields.support),
    threshold: finiteOrNull(fields.threshold),
    topCandidates: Array.isArray(fields.topCandidates) ? fields.topCandidates : [],
    modelLike: fields.modelLike !== false,
    usedOutputs: Number(fields.usedOutputs) || 0,
    totalOutputs: Number(fields.totalOutputs) || 0,
    reasonCode: fields.reasonCode || 'unknown',
    detail: fields.detail || '',
  };
}

/**
 * Evaluates a Dubias `lmfpd-sdk` Analysis object against the expected model.
 */
export function evaluateDubiasVerdict({
  expectedModel = '',
  analysis = null,
  bankModelIds = [],
  passThreshold = 0.80,
  totalOutputs = 3,
} = {}) {
  const expectedCanonical = normalizeModelId(expectedModel);
  const expectedCovered = expectedCanonical
    ? isModelCovered(expectedCanonical, bankModelIds, { engine: 'dubias' })
    : false;
  const threshold = Math.max(0.50, Math.min(0.95, finiteOrNull(passThreshold) ?? 0.80));

  if (!analysis || typeof analysis !== 'object') {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical,
      expectedCovered,
      threshold,
      usedOutputs: 0,
      totalOutputs,
      reasonCode: 'no_analysis',
      detail: 'No valid fingerprint analysis was produced.',
    });
  }

  const rawResults = Array.isArray(analysis.results) ? analysis.results : [];
  const topCandidates = rawResults.slice(0, 6).map((r) => {
    const prob = finiteOrNull(r.probability);
    return {
      model: String(r.model || ''),
      displayName: formatCanonicalModelLabel(r.display_name || r.model),
      family: String(r.family || inferModelFamily(r.model)),
      familyName: String(r.family_name || r.family || ''),
      score: finiteOrNull(r.score) ?? 0,
      probability: prob,
      relativeShare: prob,
      isExpected: expectedCanonical ? areModelsEquivalent(expectedCanonical, r.model, { engine: 'dubias' }) : false,
    };
  });

  const predictedModel = String(analysis.prediction || topCandidates[0]?.model || '');
  const predictedCanonical = normalizeModelId(predictedModel);
  const predictedName = formatCanonicalModelLabel(analysis.prediction_name || predictedModel);
  const predictedFamily = String(analysis.family_prediction_name || analysis.family_prediction || inferModelFamily(predictedModel));
  const probability = finiteOrNull(analysis.probability);
  const usedOutputs = Number(analysis.used_outputs) || 0;
  const modelLike = analysis.sequence ? analysis.sequence.model_like !== false : true;
  const decision = String(analysis.decision || 'unscorable');

  if (decision === 'not_model' || !modelLike) {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical,
      expectedCovered,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      probability,
      threshold,
      topCandidates,
      modelLike: false,
      usedOutputs,
      totalOutputs,
      reasonCode: 'not_model_like',
      detail: 'Generated integer sequence did not resemble a natural LLM distribution.',
    });
  }

  if (decision === 'unscorable' || !predictedModel) {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical,
      expectedCovered,
      threshold,
      topCandidates,
      modelLike,
      usedOutputs,
      totalOutputs,
      reasonCode: 'unscorable',
      detail: 'Not enough valid integers were parsed to compute a fingerprint.',
    });
  }

  if (!expectedCanonical) {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical: '',
      expectedCovered: false,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      probability,
      threshold,
      topCandidates,
      modelLike,
      usedOutputs,
      totalOutputs,
      reasonCode: 'no_expected_model',
      detail: 'Attribution complete; no expected model was specified for comparison.',
    });
  }

  if (!expectedCovered) {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical,
      expectedCovered: false,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      probability,
      threshold,
      topCandidates,
      modelLike,
      usedOutputs,
      totalOutputs,
      reasonCode: 'out_of_bank',
      detail: `Expected model "${expectedCanonical}" is not covered by the current Dubias reference bank.`,
    });
  }

  const matched = areModelsEquivalent(expectedCanonical, predictedModel, { engine: 'dubias' });
  const tierRelation = matched ? 'equal' : compareModelTier(expectedCanonical, predictedModel);

  if (decision === 'partial' || usedOutputs < 3 || probability === null) {
    return makeVerdict({
      status: 'mixed',
      matched,
      tierRelation,
      expectedModel,
      expectedCanonical,
      expectedCovered: true,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      probability,
      threshold,
      topCandidates,
      modelLike,
      usedOutputs,
      totalOutputs,
      reasonCode: 'partial_samples',
      detail: `Only ${usedOutputs}/${totalOutputs} valid replies were collected; ranking is uncalibrated.`,
    });
  }

  if (matched && probability >= threshold) {
    return makeVerdict({
      status: 'verified',
      matched: true,
      tierRelation: 'equal',
      expectedModel,
      expectedCanonical,
      expectedCovered: true,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      probability,
      threshold,
      topCandidates,
      modelLike,
      usedOutputs,
      totalOutputs,
      reasonCode: 'verified_match',
      detail: `Matched ${predictedName} at ${(probability * 100).toFixed(1)}% (threshold ${(threshold * 100).toFixed(0)}%).`,
    });
  }

  if (!matched && probability >= threshold) {
    const downgraded = tierRelation === 'lower';
    return makeVerdict({
      status: downgraded ? 'downgraded' : 'mismatched',
      matched: false,
      downgraded,
      tierRelation,
      expectedModel,
      expectedCanonical,
      expectedCovered: true,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      probability,
      threshold,
      topCandidates,
      modelLike,
      usedOutputs,
      totalOutputs,
      reasonCode: downgraded ? 'suspected_downgrade' : 'model_mismatch',
      detail: downgraded
        ? `Fingerprinted as lower-tier ${predictedName} (${(probability * 100).toFixed(1)}%) instead of ${formatCanonicalModelLabel(expectedCanonical)}.`
        : `Fingerprinted as ${predictedName} (${(probability * 100).toFixed(1)}%) instead of ${formatCanonicalModelLabel(expectedCanonical)}.`,
    });
  }

  if (probability >= DUBIAS_BORDERLINE_FLOOR) {
    return makeVerdict({
      status: 'mixed',
      matched,
      tierRelation,
      expectedModel,
      expectedCanonical,
      expectedCovered: true,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      probability,
      threshold,
      topCandidates,
      modelLike,
      usedOutputs,
      totalOutputs,
      reasonCode: matched ? 'borderline_match' : 'suspected_mixed_route',
      detail: `Borderline confidence (${(probability * 100).toFixed(1)}% < ${(threshold * 100).toFixed(0)}%); possible gray-test or mixed routing.`,
    });
  }

  return makeVerdict({
    status: 'inconclusive',
    matched,
    tierRelation,
    expectedModel,
    expectedCanonical,
    expectedCovered: true,
    predictedModel,
    predictedCanonical,
    predictedName,
    predictedFamily,
    probability,
    threshold,
    topCandidates,
    modelLike,
    usedOutputs,
    totalOutputs,
    reasonCode: 'low_confidence',
    detail: `Top candidate confidence (${(probability * 100).toFixed(1)}%) is below the 46% attribution floor.`,
  });
}

/**
 * Evaluates a TraceOne 48-pairs classifier result against the expected model.
 * Uses canonical model names (stripping `-low` / `-tiered` bank suffixes) and never sets `probability: 0`.
 */
export function evaluateTraceOneVerdict({
  expectedModel = '',
  result = null,
  platform = 'codex',
  bankModelIds = [],
} = {}) {
  const expectedCanonical = normalizeModelId(expectedModel);
  const expectedCovered = expectedCanonical
    ? isModelCovered(expectedCanonical, bankModelIds, { engine: 'traceone' })
    : false;

  if (!result || typeof result !== 'object') {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical,
      expectedCovered,
      usedOutputs: 0,
      totalOutputs: 1,
      reasonCode: 'no_analysis',
      detail: 'No TraceOne classification result was produced.',
    });
  }

  const validPairs = Number(result.valid) || 0;
  const usedPairs = Number(result.used) || 0;
  const path = String(result.path || 'invalid');
  const support = finiteOrNull(result.support);
  const threshold = finiteOrNull(result.threshold);
  const rawCandidates = Array.isArray(result.candidates) ? result.candidates : [];

  const topCandidates = rawCandidates.slice(0, 6).map((c) => ({
    model: String(c.model || ''),
    displayName: formatCanonicalModelLabel(c.model || c.displayName),
    family: inferModelFamily(c.model),
    familyName: platform === 'antigravity' ? 'Gemini' : 'OpenAI',
    score: finiteOrNull(c.score) ?? 0,
    probability: null,
    relativeShare: finiteOrNull(c.relativeShare),
    isExpected: expectedCanonical ? areModelsEquivalent(expectedCanonical, c.model, { engine: 'traceone' }) : false,
  }));

  if (path === 'invalid' || (!result.label && !result.closed)) {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical,
      expectedCovered,
      support,
      threshold,
      topCandidates,
      usedOutputs: validPairs >= 40 ? 1 : 0,
      totalOutputs: 1,
      reasonCode: 'invalid_format',
      detail: 'Reply did not match the required JSON array of 48 [integer, brand] pairs.',
    });
  }

  const predictedModel = String(result.label || result.closed || topCandidates[0]?.model || '');
  const predictedCanonical = normalizeModelId(predictedModel);
  const predictedName = formatCanonicalModelLabel(predictedModel);
  const predictedFamily = inferModelFamily(predictedModel);

  if (!expectedCanonical) {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical: '',
      expectedCovered: false,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      support,
      threshold,
      topCandidates,
      usedOutputs: 1,
      totalOutputs: 1,
      reasonCode: 'no_expected_model',
      detail: result.label
        ? `Attributed to ${predictedName} (${usedPairs}/48 pairs).`
        : `Rejected as unknown (closest closed-set route: ${predictedName}).`,
    });
  }

  if (!expectedCovered) {
    return makeVerdict({
      status: 'inconclusive',
      expectedModel,
      expectedCanonical,
      expectedCovered: false,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      support,
      threshold,
      topCandidates,
      usedOutputs: 1,
      totalOutputs: 1,
      reasonCode: 'out_of_bank',
      detail: `Expected model "${expectedCanonical}" is not in the TraceOne ${platform} reference set.`,
    });
  }

  const matched = Boolean(result.label) && areModelsEquivalent(expectedCanonical, result.label, { engine: 'traceone' });
  const tierRelation = predictedModel ? compareModelTier(expectedCanonical, predictedModel) : 'unknown';

  if (result.label) {
    if (matched) {
      return makeVerdict({
        status: 'verified',
        matched: true,
        tierRelation: 'equal',
        expectedModel,
        expectedCanonical,
        expectedCovered: true,
        predictedModel,
        predictedCanonical,
        predictedName,
        predictedFamily,
        support,
        threshold,
        topCandidates,
        usedOutputs: 1,
        totalOutputs: 1,
        reasonCode: 'verified_match',
        detail: `TraceOne (${platform}) matched ${predictedName} via ${path} (${usedPairs}/48 pairs).`,
      });
    }
    const downgraded = tierRelation === 'lower';
    return makeVerdict({
      status: downgraded ? 'downgraded' : 'mismatched',
      matched: false,
      downgraded,
      tierRelation,
      expectedModel,
      expectedCanonical,
      expectedCovered: true,
      predictedModel,
      predictedCanonical,
      predictedName,
      predictedFamily,
      support,
      threshold,
      topCandidates,
      usedOutputs: 1,
      totalOutputs: 1,
      reasonCode: downgraded ? 'suspected_downgrade' : 'model_mismatch',
      detail: downgraded
        ? `TraceOne (${platform}) identified lower-tier ${predictedName} instead of ${formatCanonicalModelLabel(expectedCanonical)}.`
        : `TraceOne (${platform}) identified ${predictedName} instead of ${formatCanonicalModelLabel(expectedCanonical)}.`,
    });
  }

  // Rejected as unknown by TraceOne open-set guard.
  const isNearThreshold =
    support !== null && threshold !== null && support >= threshold - TRACEONE_MARGIN_BAND;
  return makeVerdict({
    status: isNearThreshold ? 'mixed' : 'inconclusive',
    matched: false,
    tierRelation,
    expectedModel,
    expectedCanonical,
    expectedCovered: true,
    predictedModel: result.closed || '',
    predictedCanonical: normalizeModelId(result.closed || ''),
    predictedName: result.closed ? formatCanonicalModelLabel(result.closed) : '',
    predictedFamily: result.closed ? inferModelFamily(result.closed) : '',
    support,
    threshold,
    topCandidates,
    usedOutputs: 1,
    totalOutputs: 1,
    reasonCode: isNearThreshold ? 'borderline_unknown' : 'rejected_unknown',
    detail: result.closed
      ? `Rejected by TraceOne support gate (closest: ${formatCanonicalModelLabel(result.closed)}).`
      : 'Rejected by TraceOne support gate as unknown.',
  });
}

/**
 * Formats a privacy-safe diagnostic summary string (no prompt text, raw numbers, URLs, or API keys).
 */
export function formatDiagnosticSummary(record) {
  if (!record || typeof record !== 'object') return 'No fingerprint runs recorded yet.';
  const v = record.verdict || {};
  const lines = [
    `Model Fingerprint Report (${record.engine || 'unknown'} / ${record.channel || 'unknown'})`,
    `Verdict: ${String(v.status || 'inconclusive').toUpperCase()} (${v.reasonCode || 'unknown'})`,
    `Expected: ${v.expectedModel || '—'}${record.effort ? ` [effort=${record.effort}]` : ''}`,
    `Predicted: ${v.predictedName || v.predictedModel || '—'}`,
  ];
  const prob = finiteOrNull(v.probability);
  const supp = finiteOrNull(v.support);
  const thresh = finiteOrNull(v.threshold);
  if (prob !== null) {
    lines.push(`Probability: ${(prob * 100).toFixed(1)}% (threshold ${((thresh ?? 0.8) * 100).toFixed(0)}%)`);
  } else if (supp !== null) {
    lines.push(`Support: ${(supp * 100).toFixed(1)}%${thresh !== null ? ` (threshold ${(thresh * 100).toFixed(0)}%)` : ''}`);
  }
  const thinking = (Array.isArray(record.samples) ? record.samples : []).reduce(
    (sum, s) => sum + (Number(s?.usage?.thinkingTokens) || 0),
    0
  );
  if (thinking > 0) {
    lines.push(`Thinking tokens: ${thinking}`);
  }
  lines.push(`Samples used: ${v.usedOutputs ?? 0}/${v.totalOutputs ?? 0}`);
  if (Array.isArray(v.topCandidates) && v.topCandidates.length > 0) {
    lines.push(
      `Top candidates: ${v.topCandidates
        .slice(0, 5)
        .map((c) => {
          const cp = finiteOrNull(c.probability);
          const rel = finiteOrNull(c.relativeShare);
          if (cp !== null) return `${c.displayName || c.model} ${(cp * 100).toFixed(1)}%`;
          if (rel !== null) return `${c.displayName || c.model} ${(rel * 100).toFixed(1)}%`;
          return `${c.displayName || c.model} ${Number(c.score ?? 0).toFixed(3)}`;
        })
        .join(', ')}`
    );
  }
  return lines.join('\n');
}
