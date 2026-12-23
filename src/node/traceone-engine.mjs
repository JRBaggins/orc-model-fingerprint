// TraceOne 48-pairs engine wrapper for offline Codex (11 routes) and Antigravity (6 routes).
// Loads vendored JSON assets via fs.readFile and calls pure exported functions directly
// (never invokes browser fetch()-based loaders inside Node).
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  identifyPairs48 as identifyGeminiPairs48,
  preparePairs48 as prepareGeminiPairs48,
} from '../../vendor/traceone/antigravity-pairs48.js';
import { PAIRS48_PROMPT } from '../../vendor/traceone/pairs48-prompt.js';
import {
  identifyCodex,
  identifyPairs48 as identifyCodexBaseline,
  preparePairs48 as prepareCodexPairs48,
} from '../../vendor/traceone/pairs48.js';
import { formatCanonicalModelLabel } from '../core/model-catalog.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, '..', '..', 'vendor', 'traceone', 'data');

const CODEX_ROUTES_STATIC = [
  'gpt-5.6-luna',
  'gpt-5.6-terra',
  'gpt-5.6-sol',
  'gpt-6-astra',
  'gpt-6-sol',
  'gpt-6-luna',
  'gpt-6.1-sol',
  'gpt-6.1-terra',
  'gpt-6.2-sol',
  'gpt-6.2-astra',
  'gpt-6.3-astra',
];

const GEMINI_ROUTES_STATIC = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash-tiered',
  'gemini-4-hydrogen-low',
  'gemini-4-carbon-low',
  'gemini-4-neon-low',
  'gemini-pro-orchestrator-argon',
];

async function readJson(fileName) {
  const raw = await readFile(join(DATA_DIR, fileName), 'utf8');
  return JSON.parse(raw);
}

function softmax(scores) {
  if (!Array.isArray(scores) || scores.length === 0) return [];
  const maxVal = Math.max(...scores.map((x) => (Number.isFinite(Number(x)) ? Number(x) : -1e9)));
  const exps = scores.map((x) => Math.exp((Number.isFinite(Number(x)) ? Number(x) : -1e9) - maxVal));
  const total = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((e) => e / total);
}

function buildCandidates(result, modelData, platform, baselineResult = null) {
  if (result?.path === 'astra63') {
    const astraShare = Math.max(0.05, Math.min(0.999, Number(result.support) || 0.9));
    const baseScores = Array.isArray(baselineResult?.scores) ? baselineResult.scores : null;
    const baseRoutes =
      baselineResult?.path === 'agreement' && Array.isArray(modelData?.expanded?.rank?.routes)
        ? modelData.expanded.rank.routes
        : Array.isArray(modelData?.legacy?.rank?.routes)
          ? modelData.legacy.rank.routes
          : [];
    const runnerUps = [];
    if (baseScores && baseScores.length === baseRoutes.length) {
      const shares = softmax(baseScores);
      const remShare = Math.max(0, 1 - astraShare);
      for (let i = 0; i < baseRoutes.length; i++) {
        runnerUps.push({
          model: baseRoutes[i],
          displayName: formatCanonicalModelLabel(baseRoutes[i]),
          score: Number.isFinite(Number(baseScores[i])) ? Number(baseScores[i]) : 0,
          relativeShare: shares[i] * remShare,
        });
      }
      runnerUps.sort((a, b) => b.score - a.score);
    }
    return [
      {
        model: result.label || 'gpt-6.3-astra',
        displayName: formatCanonicalModelLabel(result.label || 'gpt-6.3-astra'),
        score: Number(result.support) || astraShare,
        relativeShare: astraShare,
      },
      ...runnerUps.slice(0, 5),
    ];
  }

  const scoreArr = Array.isArray(result?.scores) ? result.scores : null;
  const routes =
    result?.path === 'agreement' && Array.isArray(modelData?.expanded?.rank?.routes)
      ? modelData.expanded.rank.routes
      : Array.isArray(modelData?.legacy?.rank?.routes)
        ? modelData.legacy.rank.routes
        : platform === 'antigravity'
          ? GEMINI_ROUTES_STATIC
          : CODEX_ROUTES_STATIC;

  if (!scoreArr || scoreArr.length !== routes.length) {
    if (result?.label || result?.closed) {
      const m = result.label || result.closed;
      return [{
        model: m,
        displayName: formatCanonicalModelLabel(m),
        score: Number(result.support ?? 1),
        relativeShare: Number.isFinite(Number(result.support)) ? Number(result.support) : 1,
      }];
    }
    return [];
  }

  const shares = softmax(scoreArr);
  return routes
    .map((model, idx) => ({
      model,
      displayName: formatCanonicalModelLabel(model),
      score: Number.isFinite(Number(scoreArr[idx])) ? Number(scoreArr[idx]) : 0,
      relativeShare: shares[idx],
    }))
    .sort((a, b) => b.score - a.score);
}

export function createTraceOneEngine() {
  let codexReady = null;
  let astra63Model = null;
  let codexLoadPromise = null;
  let geminiReady = null;
  let geminiLoadPromise = null;

  async function ensureCodexLoaded() {
    if (codexReady && astra63Model) return { codexReady, astra63Model };
    if (!codexLoadPromise) {
      codexLoadPromise = (async () => {
        const [core, expanded, astra] = await Promise.all([
          readJson('pairs48-v1-core.json'),
          readJson('pairs48-v1-expanded.json'),
          readJson('astra63-v1.json'),
        ]);
        // Attach the expanded ranker so vendored pairs48.js runs verbatim with full 97.6% parity.
        core.expanded = expanded;
        codexReady = prepareCodexPairs48(core);
        astra63Model = astra;
        return { codexReady, astra63Model };
      })().catch((err) => {
        codexLoadPromise = null;
        throw err;
      });
    }
    return codexLoadPromise;
  }

  async function ensureGeminiLoaded() {
    if (geminiReady) return geminiReady;
    if (!geminiLoadPromise) {
      geminiLoadPromise = (async () => {
        const gem = await readJson('pairs48-gemini-v1.json');
        geminiReady = prepareGeminiPairs48(gem);
        return geminiReady;
      })().catch((err) => {
        geminiLoadPromise = null;
        throw err;
      });
    }
    return geminiLoadPromise;
  }

  function getPrompt() {
    return PAIRS48_PROMPT;
  }

  function getRoutes(platform = 'codex') {
    return platform === 'antigravity' ? [...GEMINI_ROUTES_STATIC] : [...CODEX_ROUTES_STATIC];
  }

  function getStatus() {
    return {
      available: true,
      offline: true,
      codexLoaded: Boolean(codexReady),
      geminiLoaded: Boolean(geminiReady),
      codexRoutes: [...CODEX_ROUTES_STATIC],
      geminiRoutes: [...GEMINI_ROUTES_STATIC],
      totalRoutes: CODEX_ROUTES_STATIC.length + GEMINI_ROUTES_STATIC.length,
    };
  }

  async function analyze({ text = '', platform = 'codex' } = {}) {
    const safePlatform = platform === 'antigravity' ? 'antigravity' : 'codex';
    if (safePlatform === 'antigravity') {
      const model = await ensureGeminiLoaded();
      const raw = identifyGeminiPairs48(String(text ?? ''), model);
      return {
        platform: safePlatform,
        raw,
        label: raw.label ?? null,
        closed: raw.closed ?? null,
        baseline: raw.baseline ?? null,
        path: raw.path ?? 'invalid',
        valid: Boolean(raw.valid),
        used: Number(raw.used) || 0,
        support: Number.isFinite(Number(raw.support)) ? Number(raw.support) : null,
        threshold: Number.isFinite(Number(raw.threshold)) ? Number(raw.threshold) : null,
        near: Number.isFinite(Number(raw.near)) ? Number(raw.near) : null,
        candidates: buildCandidates(raw, model, safePlatform),
        bankModelIds: [...GEMINI_ROUTES_STATIC],
      };
    }

    const { codexReady: model, astra63Model: astra } = await ensureCodexLoaded();
    const raw = identifyCodex(String(text ?? ''), model, astra);
    // When matched via the astra63 extension, also run baseline ranking to populate runner-ups.
    const baselineResult = raw.path === 'astra63' ? identifyCodexBaseline(String(text ?? ''), model) : null;
    return {
      platform: safePlatform,
      raw,
      label: raw.label ?? null,
      closed: raw.closed ?? null,
      baseline: raw.baseline ?? baselineResult?.closed ?? null,
      path: raw.path ?? 'invalid',
      valid: Boolean(raw.valid),
      used: Number(raw.used) || 0,
      support: Number.isFinite(Number(raw.support)) ? Number(raw.support) : null,
      threshold: Number.isFinite(Number(raw.threshold)) ? Number(raw.threshold) : null,
      near: Number.isFinite(Number(raw.near)) ? Number(raw.near) : null,
      candidates: buildCandidates(raw, model, safePlatform, baselineResult),
      bankModelIds: [...CODEX_ROUTES_STATIC],
    };
  }

  /**
   * Counts valid [integer, brand] pairs locally for live paste UI feedback without loading full banks.
   */
  function countPairsPreview(text) {
    const input = String(text ?? '').trim();
    if (!input) return 0;
    const fenced = input.startsWith('```') && input.endsWith('```');
    const plain = fenced ? (input.includes('\n') ? input.slice(input.indexOf('\n') + 1, -3).trim() : '') : input;
    try {
      const arr = JSON.parse(plain);
      if (!Array.isArray(arr)) return 0;
      let count = 0;
      for (const item of arr) {
        if (Array.isArray(item) && item.length === 2 && Number.isSafeInteger(item[0]) && typeof item[1] === 'string' && item[1].trim()) {
          count += 1;
        }
      }
      return count;
    } catch {
      return 0;
    }
  }

  return {
    getPrompt,
    getRoutes,
    getStatus,
    analyze,
    countPairsPreview,
    ensureCodexLoaded,
    ensureGeminiLoaded,
  };
}
