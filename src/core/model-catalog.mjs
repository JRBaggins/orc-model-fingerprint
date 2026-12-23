// Pure model ID normalization, family detection, tier comparison, and equivalence rules.
// Zero Node built-ins; safe for both worker and browser view modules.

const EFFORT_SUFFIXES = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent', 'thinking', 'tiered'];
const EFFORT_RE = new RegExp(`-(?:${EFFORT_SUFFIXES.join('|')})$`, 'i');
const EXTRACT_EFFORT_RE = /-(none|minimal|low|medium|high|xhigh|max)$/i;
const CLAUDE_ALIASES = new Set(['opus', 'sonnet', 'haiku', 'fable']);

export const STANDARD_BATCH_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const ORCHESTRATOR_MAP = {
  'gemini-pro-orchestrator-neon': 'gemini-4-neon',
  'gemini-pro-orchestrator-carbon': 'gemini-4-carbon',
  'gemini-pro-orchestrator': 'gemini-4-carbon',
  'gemini-pro-orchestrator-hydrogen': 'gemini-4-hydrogen',
  'gemini-pro-orchestrator-helium': 'gemini-4-helium',
  'gemini-pro-orchestrator-argon': 'gemini-4-argon',
};

const EXACT_LABELS = {
  'gemini-pro-orchestrator-neon': 'Gemini Neon (Orchestrator)',
  'gemini-pro-orchestrator-carbon': 'Gemini Carbon (Orchestrator)',
  'gemini-pro-orchestrator': 'Gemini Carbon (Orchestrator)',
  'gemini-pro-orchestrator-hydrogen': 'Gemini Hydrogen (Orchestrator)',
  'gemini-pro-orchestrator-helium': 'Gemini Helium (Orchestrator)',
  'gemini-pro-orchestrator-argon': 'Gemini Argon (Orchestrator)',
  'gemini-4-neon': 'Gemini 4 Neon',
  'gemini-4-carbon': 'Gemini 4 Carbon',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gemini-4-argon': 'Gemini 4 Argon',
  'gemini-helium': 'Gemini Helium',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gpt-6.3-astra': 'GPT-6.3 Astra',
  'gpt-6.2-astra': 'GPT-6.2 Astra',
  'gpt-6.2-sol': 'GPT-6.2 Sol',
  'gpt-6.1-sol': 'GPT-6.1 Sol',
  'gpt-6.1-terra': 'GPT-6.1 Terra',
  'gpt-6-astra': 'GPT-6 Astra',
  'gpt-6-sol': 'GPT-6 Sol',
  'gpt-6-luna': 'GPT-6 Luna',
  'gpt-5.6-sol': 'GPT-5.6 Sol',
  'gpt-5.6-terra': 'GPT-5.6 Terra',
  'gpt-5.6-luna': 'GPT-5.6 Luna',
  'gpt-5.5': 'GPT-5.5',
  'gpt-5.4': 'GPT-5.4',
  'claude-opus-5.5': 'Claude Opus 5.5',
  'claude-opus-5': 'Claude Opus 5',
  'claude-opus-4.8': 'Claude Opus 4.8',
  'claude-opus-4.7': 'Claude Opus 4.7',
  'claude-opus-4.6': 'Claude Opus 4.6',
  'claude-sonnet-5.5': 'Claude Sonnet 5.5',
  'claude-sonnet-5': 'Claude Sonnet 5',
  'claude-sonnet-4.6': 'Claude Sonnet 4.6',
  'claude-haiku-5.5': 'Claude Haiku 5.5',
  'claude-haiku-4.5': 'Claude Haiku 4.5',
  'claude-fable-5.2': 'Claude Fable 5.2',
  'claude-fable-5.1': 'Claude Fable 5.1',
  'claude-fable-5': 'Claude Fable 5',
  opus: 'Claude Opus',
  sonnet: 'Claude Sonnet',
  haiku: 'Claude Haiku',
  fable: 'Claude Fable',
};

// Conservative relative capability tier within each model family.
export const MODEL_TIERS = {
  // OpenAI GPT
  'gpt-4o': 10,
  'gpt-5.4': 40,
  'gpt-5.5': 50,
  'gpt-5.6-luna': 52,
  'gpt-5.6-terra': 56,
  'gpt-5.6-sol': 60,
  'gpt-6-luna': 62,
  'gpt-6-sol': 68,
  'gpt-6.1-terra': 70,
  'gpt-6-astra': 75,
  'gpt-6.1-sol': 75,
  'gpt-6.2-sol': 78,
  'gpt-6.2-astra': 85,
  'gpt-6.3-astra': 90,
  // Anthropic Claude
  'claude-haiku-4.5': 20,
  'claude-haiku-5.5': 35,
  'claude-sonnet-4.6': 45,
  'claude-sonnet-5': 55,
  'claude-opus-4.6': 60,
  'claude-sonnet-5.5': 65,
  'claude-opus-4.7': 66,
  'claude-opus-4.8': 72,
  'claude-opus-5': 80,
  'claude-fable-5': 82,
  'claude-fable-5.1': 86,
  'claude-opus-5.5': 90,
  'claude-fable-5.2': 92,
  // Google Gemini
  'gemini-3.5-flash-lite': 20,
  'gemini-3.5-flash': 28,
  'gemini-3.6-flash': 32,
  'gemini-3.7-flash': 36,
  'gemini-3.8-flash': 42,
  'gemini-2.5-pro': 45,
  'gemini-3.1-pro-preview': 55,
  'gemini-4-hydrogen': 68,
  'gemini-4-argon': 72,
  'gemini-4-carbon': 80,
  'gemini-4-neon': 88,
};

// CPRS/Dubias reference-bank equivalences (models whose banks merge or alias).
const DUBIAS_EQUIVALENCE = {
  'gpt-6.1-sol': 'gpt-6-astra',
  'deepseek-flash': 'deepseek-v4.1-flash-1017',
};

const PLACEHOLDER_MODELS = new Set([
  '',
  'unknown',
  'default',
  'auto',
  'none',
  'null',
  'undefined',
]);

export function isPlaceholderModel(rawModel) {
  const s = String(rawModel ?? '').trim();
  if (!s) return true;
  if (PLACEHOLDER_MODELS.has(s.toLowerCase())) return true;
  if (/\s/.test(s)) return true;
  // Localized non-ASCII placeholder labels are not valid CLI model IDs.
  if (/[^\x21-\x7e]/.test(s)) return true;
  return false;
}

export function isClaudeAlias(rawModel) {
  const s = String(rawModel ?? '').trim().toLowerCase();
  return CLAUDE_ALIASES.has(s);
}

export function isOrchestratorModel(rawModel) {
  const bare = stripPrefixAndVariant(rawModel);
  return /^gemini-pro-orchestrator(?:-[a-z0-9]+)?$/i.test(bare);
}

function stripPrefixAndVariant(rawModel) {
  const s = String(rawModel ?? '').trim().toLowerCase();
  if (!s) return '';
  const afterSlash = s.includes('/') ? s.slice(s.lastIndexOf('/') + 1) : s;
  return afterSlash.split('@')[0];
}

export function extractEffortFromModelId(rawModel) {
  const bare = stripPrefixAndVariant(rawModel);
  const m = EXTRACT_EFFORT_RE.exec(bare);
  return m ? m[1].toLowerCase() : null;
}

export function normalizeModelId(rawModel) {
  const s = String(rawModel ?? '').trim();
  if (!s || isPlaceholderModel(s)) return '';

  let id = stripPrefixAndVariant(s);
  if (!id) return '';

  // Remove 8-digit build dates such as -20251001 or -20260401 while keeping 4-digit model tags like -1017.
  id = id.replace(/-\d{8}$/, '');

  // Strip trailing effort/thinking qualifiers (e.g. gemini-4-neon-high, claude-opus-5-5-thinking).
  let prev = '';
  while (id !== prev && EFFORT_RE.test(id)) {
    prev = id;
    id = id.replace(EFFORT_RE, '');
  }

  // Re-strip date if it sat before the effort suffix (e.g. claude-haiku-4-5-20251001-low).
  id = id.replace(/-\d{8}$/, '');

  // Map Antigravity orchestrator wrappers to their planner model identity.
  if (Object.hasOwn(ORCHESTRATOR_MAP, id)) {
    return ORCHESTRATOR_MAP[id];
  }

  // Normalize hyphenated Claude version numbers: claude-opus-5-5 -> claude-opus-5.5.
  id = id.replace(/^(claude-(?:opus|sonnet|haiku|fable)-\d+)-(\d+)$/, '$1.$2');
  // Normalize hyphenated Gemini minor if ever formatted as gemini-3-8-flash -> gemini-3.8-flash.
  id = id.replace(/^(gemini-\d+)-(\d+)(-(?:flash|pro|lite|preview).*)$/, '$1.$2$3');

  return id;
}

export function inferModelFamily(rawModel) {
  const id = normalizeModelId(rawModel) || stripPrefixAndVariant(rawModel);
  if (!id) return 'other';
  if (CLAUDE_ALIASES.has(id)) return 'anthropic';
  if (/^(?:gpt|o1|o3|o4|codex)/i.test(id)) return 'openai';
  if (/^claude/i.test(id)) return 'anthropic';
  if (/^gemini/i.test(id)) return 'google';
  if (/^deepseek/i.test(id)) return 'deepseek';
  if (/^qwen/i.test(id)) return 'qwen';
  if (/^glm/i.test(id)) return 'glm';
  if (/^grok/i.test(id)) return 'grok';
  if (/^kimi/i.test(id)) return 'kimi';
  if (/^minimax/i.test(id)) return 'minimax';
  return 'other';
}

export function compareModelTier(expectedRaw, predictedRaw) {
  const exp = normalizeModelId(expectedRaw);
  const pred = normalizeModelId(predictedRaw);
  if (!exp || !pred) return 'unknown';
  const expFam = inferModelFamily(exp);
  const predFam = inferModelFamily(pred);
  if (expFam !== predFam) return 'different_family';
  const expTier = Object.hasOwn(MODEL_TIERS, exp) ? MODEL_TIERS[exp] : null;
  const predTier = Object.hasOwn(MODEL_TIERS, pred) ? MODEL_TIERS[pred] : null;
  if (expTier === null || predTier === null) return 'unknown';
  if (predTier < expTier) return 'lower';
  if (predTier > expTier) return 'higher';
  return 'equal';
}

function matchesClaudeAlias(a, b) {
  if (CLAUDE_ALIASES.has(a) && (b === `claude-${a}` || b.startsWith(`claude-${a}-`))) return true;
  if (CLAUDE_ALIASES.has(b) && (a === `claude-${b}` || a.startsWith(`claude-${b}-`))) return true;
  return false;
}

export function areModelsEquivalent(left, right, { engine = 'dubias' } = {}) {
  let a = normalizeModelId(left);
  let b = normalizeModelId(right);
  if (!a || !b) return false;
  if (matchesClaudeAlias(a, b)) return true;
  if (engine === 'dubias') {
    a = DUBIAS_EQUIVALENCE[a] ?? a;
    b = DUBIAS_EQUIVALENCE[b] ?? b;
  }
  return a === b;
}

export function isModelCovered(rawModel, bankModelIds = [], { engine = 'dubias' } = {}) {
  const norm = normalizeModelId(rawModel);
  if (!norm || !Array.isArray(bankModelIds) || bankModelIds.length === 0) return false;
  const target = engine === 'dubias' ? (DUBIAS_EQUIVALENCE[norm] ?? norm) : norm;
  for (const id of bankModelIds) {
    const cand = normalizeModelId(id);
    if (!cand) continue;
    if (matchesClaudeAlias(target, cand)) return true;
    const mapped = engine === 'dubias' ? (DUBIAS_EQUIVALENCE[cand] ?? cand) : cand;
    if (mapped && mapped === target) return true;
  }
  return false;
}

/**
 * Display label preserving an explicit effort suffix when present (for requested models / pickers).
 */
export function formatModelLabel(rawModel) {
  const trimmed = String(rawModel ?? '').trim();
  if (!trimmed) return '—';
  const bare = stripPrefixAndVariant(trimmed);
  if (Object.hasOwn(EXACT_LABELS, bare)) return EXACT_LABELS[bare];
  const norm = normalizeModelId(trimmed);
  if (norm && Object.hasOwn(EXACT_LABELS, norm)) {
    const effort = extractEffortFromModelId(trimmed);
    return effort ? `${EXACT_LABELS[norm]} (${capitalize(effort)})` : EXACT_LABELS[norm];
  }
  return trimmed;
}

/**
 * Canonical model identity label stripping reference-bank collection suffixes such as `-low` or `-tiered`.
 * Always use this for fingerprinted predictions so users are never misled by `(Low)` when testing `high`.
 */
export function formatCanonicalModelLabel(rawModel) {
  const trimmed = String(rawModel ?? '').trim();
  if (!trimmed) return '—';
  const norm = normalizeModelId(trimmed);
  if (norm && Object.hasOwn(EXACT_LABELS, norm)) {
    return EXACT_LABELS[norm];
  }
  return norm || trimmed;
}

export function inferTraceOnePlatform(agentOrModel) {
  const s = String(agentOrModel ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'agy' || s === 'antigravity' || s === 'gemini' || s.startsWith('gemini')) return 'antigravity';
  if (s === 'codex' || s === 'openai' || s.startsWith('gpt-') || s.startsWith('o3') || s.startsWith('o4')) return 'codex';
  return null;
}

export function isValidCliModelId(agent, rawModel) {
  if (isPlaceholderModel(rawModel)) return false;
  const s = String(rawModel).trim();
  if (!/^[A-Za-z0-9._:@/-]{2,120}$/.test(s)) return false;
  if (agent === 'claude') {
    return !/^(?:gpt-|gemini-|o[134]-)/i.test(s);
  }
  return true;
}

function capitalize(str) {
  const s = String(str ?? '');
  return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '';
}
