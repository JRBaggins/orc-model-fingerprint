// Read-only, realpath-confined Orca subscription, account, model, and workspace context detector.
// Never reads credential files, vaults, or auth tokens. Account switching uses `orca account select`.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { promisify } from 'node:util';
import {
  STANDARD_BATCH_EFFORTS,
  extractEffortFromModelId,
  formatModelLabel,
  isClaudeAlias,
  isOrchestratorModel,
  isPlaceholderModel,
} from '../core/model-catalog.mjs';

const execFileAsync = promisify(execFile);

const HEAD_BYTES = 128 * 1024;
const TAIL_BYTES = 512 * 1024;
const ACCOUNTS_TTL_MS = 30_000;
const MODELS_TTL_MS = 60_000;
const FAILURE_TTL_MS = 15_000;
const CLI_TIMEOUT_MS = 8_000;
const MAX_CLI_BUFFER = 4 * 1024 * 1024;
const MAX_CODEX_DAYS_LOOKBACK = 21;

const DEFAULT_ORCA_BIN_CANDIDATES = [
  '/Applications/Orca.app/Contents/Resources/bin/orca',
  '/usr/local/bin/orca',
  '/opt/homebrew/bin/orca',
];

const AGENT_META = [
  { id: 'codex', orcaAgentId: 'codex', name: 'Codex' },
  { id: 'agy', orcaAgentId: 'antigravity', name: 'Antigravity' },
  { id: 'claude', orcaAgentId: 'claude', name: 'Claude' },
];

function cleanStr(val) {
  return typeof val === 'string' ? val.trim() : '';
}

function resolveRoot(setting, fallback, home) {
  let p = cleanStr(setting);
  if (!p || p.includes('\0')) return fallback;
  if (p === '~') p = home;
  else if (p.startsWith('~/') || p.startsWith('~\\')) p = join(home, p.slice(2));
  return isAbsolute(p) ? normalize(p) : fallback;
}

function sameOrInside(child, root) {
  if (!child || !root) return false;
  const a = String(child).replace(/[\\/]+$/, '');
  const b = String(root).replace(/[\\/]+$/, '');
  return a === b || a.startsWith(b + sep) || a.startsWith(`${b}/`);
}

function claudeProjectDirNames(cwd) {
  return [...new Set([cwd.replace(/[^A-Za-z0-9]/g, '-'), cwd.replace(/[\\/.:]/g, '-')])];
}

export function resolveOrcaBin(configuredPath = '') {
  const trimmed = cleanStr(configuredPath);
  if (trimmed) {
    return isAbsolute(trimmed) && existsSync(trimmed) ? trimmed : null;
  }
  for (const candidate of DEFAULT_ORCA_BIN_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return 'orca';
}

export function parseOrcaAccountsJson(rawJson) {
  let obj = rawJson;
  if (typeof rawJson === 'string') {
    try {
      obj = JSON.parse(rawJson);
    } catch {
      return { byAgent: {}, byAccountId: {} };
    }
  }
  if (!obj || typeof obj !== 'object') return { byAgent: {}, byAccountId: {} };
  const root = obj.result && typeof obj.result === 'object' ? obj.result : obj;
  const rateLimits = root.rateLimits && typeof root.rateLimits === 'object' ? root.rateLimits : {};
  const byAgent = {};
  const byAccountId = {};

  function parseProvider(rawKey, targetKey) {
    const sec = root[rawKey];
    const rl = rateLimits[rawKey] && typeof rateLimits[rawKey] === 'object' ? rateLimits[rawKey] : {};
    if (!sec || typeof sec !== 'object') return;

    const rawAccounts = Array.isArray(sec.accounts) ? sec.accounts : [];
    const accounts = [];
    for (const a of rawAccounts) {
      if (!a || typeof a !== 'object') continue;
      const id = cleanStr(a.id);
      const email = cleanStr(a.email);
      const label = cleanStr(a.label || a.name) || email || id;
      const authMethod = cleanStr(a.authMethod);
      const workspaceLabel = cleanStr(a.workspaceLabel);
      accounts.push({ id, email, label, authMethod, workspaceLabel, isSystem: false });
      if (id) byAccountId[id] = { agent: targetKey, email, label, authMethod, workspaceLabel };
    }

    const sys = sec.systemDefault && typeof sec.systemDefault === 'object' ? sec.systemDefault : null;
    if (sys?.hasAuth === true) {
      const sysEmail = cleanStr(sys.email);
      accounts.push({
        id: 'system',
        email: sysEmail,
        label: sysEmail ? `${sysEmail} (System)` : 'System Default',
        authMethod: cleanStr(sys.authKind) || 'oauth',
        workspaceLabel: cleanStr(sys.workspaceLabel),
        isSystem: true,
      });
    }

    const activeId = cleanStr(sec.activeAccountId);
    const activeManaged = activeId ? accounts.find((a) => a.id === activeId) : null;
    const activeAccountId = activeManaged?.id || (sys?.hasAuth === true ? 'system' : '') || accounts[0]?.id || '';
    const rlEmail = cleanStr(rl.usageMetadata?.account?.email);
    const email =
      activeManaged?.email ||
      cleanStr(sec.currentAccount?.email) ||
      cleanStr(sys?.email) ||
      rlEmail ||
      accounts.find((a) => a.email)?.email ||
      '';
    const rlStatus = cleanStr(rl.status).toLowerCase();
    const signedIn =
      accounts.length > 0 ||
      Boolean(sys?.hasAuth === true) ||
      rlStatus === 'ok';
    const plan = cleanStr(rl.planType);

    byAgent[targetKey] = {
      email,
      plan,
      signedIn,
      rateLimitStatus: rlStatus || 'unknown',
      accountId: activeAccountId,
      accounts,
      workspaceLabel: activeManaged?.workspaceLabel || cleanStr(sys?.workspaceLabel) || '',
    };
  }

  parseProvider('antigravity', 'agy');
  parseProvider('codex', 'codex');
  parseProvider('claude', 'claude');
  return { byAgent, byAccountId };
}

export function isPrimaryModel(agent, id) {
  const s = String(id || '').trim().toLowerCase();
  if (!s || isPlaceholderModel(s)) return false;
  if (agent === 'codex') {
    return /^gpt-/i.test(s) && !s.includes('/');
  }
  if (agent === 'agy') {
    // Keep Gemini and Claude concrete models as primary; exclude Orchestrator wrappers from batch default.
    return (/^gemini-/i.test(s) || /^claude-/i.test(s)) && !isOrchestratorModel(s);
  }
  if (agent === 'claude') {
    return isClaudeAlias(s) || /^claude-/i.test(s);
  }
  return true;
}

export function normalizeCatalogModels(agent, rawList = []) {
  const out = [];
  const seen = new Set();
  for (const m of Array.isArray(rawList) ? rawList : []) {
    if (!m || typeof m.id !== 'string') continue;
    const id = cleanStr(m.id);
    if (!id || seen.has(id) || isPlaceholderModel(id)) continue;
    seen.add(id);
    const allEfforts = Array.isArray(m.efforts)
      ? m.efforts.map((e) => cleanStr(typeof e === 'string' ? e : e?.value)).filter(Boolean)
      : [];
    const efforts = allEfforts.filter((e) => STANDARD_BATCH_EFFORTS.includes(e));
    out.push({
      id,
      label: cleanStr(m.label) || formatModelLabel(id),
      isDefault: m.isDefault === true,
      primary: isPrimaryModel(agent, id),
      isOrchestrator: isOrchestratorModel(id),
      efforts: efforts.length > 0 ? efforts : allEfforts,
      allEfforts,
    });
  }
  return out;
}

export function parseAgyModelsText(output) {
  const byBase = new Map();
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || /^fetching\b/i.test(trimmed)) continue;
    const parts = trimmed.split('\t');
    const id = cleanStr(parts[0]);
    if (!id || !/^[A-Za-z0-9._:@/-]+$/.test(id)) continue;
    const effort = extractEffortFromModelId(id);
    const baseId = effort ? id.slice(0, -(effort.length + 1)) : id;
    if (!byBase.has(baseId)) {
      byBase.set(baseId, {
        id: baseId,
        label: formatModelLabel(baseId),
        isDefault: false,
        efforts: [],
      });
    }
    if (effort && !byBase.get(baseId).efforts.includes(effort)) {
      byBase.get(baseId).efforts.push(effort);
    }
  }
  return normalizeCatalogModels('agy', [...byBase.values()]);
}

export function parseCodexConfigToml(rawToml) {
  const text = String(rawToml ?? '');
  let model = '';
  let effort = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) break;
    const mModel = /^model\s*=\s*['"]([^'"]+)['"]/.exec(line);
    if (mModel) model = cleanStr(mModel[1]);
    const mEffort = /^model_reasoning_effort\s*=\s*['"]([^'"]+)['"]/.exec(line);
    if (mEffort) effort = cleanStr(mEffort[1]);
  }
  return { model, effort };
}

async function readHead(filePath, bytes = HEAD_BYTES) {
  const handle = await open(filePath, 'r').catch(() => null);
  if (!handle) return '';
  try {
    const buf = Buffer.allocUnsafe(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

async function readTailLines(filePath, maxBytes = TAIL_BYTES) {
  const info = await stat(filePath).catch(() => null);
  if (!info?.isFile()) return [];
  const handle = await open(filePath, 'r').catch(() => null);
  if (!handle) return [];
  try {
    const len = Math.min(info.size, maxBytes);
    const start = info.size - len;
    const buf = Buffer.allocUnsafe(len);
    const { bytesRead } = await handle.read(buf, 0, len, start);
    let text = buf.subarray(0, bytesRead).toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      text = nl >= 0 ? text.slice(nl + 1) : '';
    }
    return text.split('\n').filter((l) => l.trim());
  } finally {
    await handle.close();
  }
}

async function isAllowedPath(filePath, allowedRoots) {
  if (!filePath || !/\.jsonl$/i.test(filePath)) return null;
  const resolved = await realpath(filePath).catch(() => null);
  if (!resolved) return null;
  for (const root of allowedRoots) {
    if (!root) continue;
    const resolvedRoot = await realpath(root).catch(() => normalize(root));
    if (sameOrInside(resolved, resolvedRoot)) return resolved;
  }
  return null;
}

function extractAgyMetaFromHead(rawHead) {
  const firstNl = rawHead.indexOf('\n');
  const firstLine = firstNl >= 0 ? rawHead.slice(0, firstNl) : rawHead;
  let text = rawHead;
  try {
    const obj = JSON.parse(firstLine);
    if (typeof obj?.content === 'string') text = obj.content;
  } catch {
    text = rawHead.replace(/\\n/g, '\n');
  }
  let cwd = '';
  const activeMatch = /Active Workspaces:\s*\n(?:- ([^\n]+)\n)+/m.exec(text);
  if (activeMatch) {
    const items = activeMatch[0]
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('- '))
      .map((l) => l.slice(2).trim())
      .filter((p) => p && !p.includes('/chat-scratch/'));
    if (items.length) cwd = items[items.length - 1];
  }
  if (!cwd) {
    const m = /Command Working Directory:\s*([^\n]+)/.exec(text);
    if (m) cwd = m[1].trim();
  }
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(text);
  const title = reqMatch ? reqMatch[1].replace(/\s+/g, ' ').trim().slice(0, 72) : 'Antigravity Session';
  return { cwd, title };
}

function summarizeCodexTail(lines) {
  let model = '';
  let effort = '';
  let turnCount = 0;
  let errorCount = 0;
  let title = '';
  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const payload = obj?.payload && typeof obj.payload === 'object' ? obj.payload : obj;
    if (obj.type === 'turn_context') {
      if (cleanStr(payload.model)) model = cleanStr(payload.model);
      if (cleanStr(payload.effort)) effort = cleanStr(payload.effort);
    } else if (obj.type === 'token_usage_record') {
      turnCount += 1;
      if (cleanStr(payload.model)) model = cleanStr(payload.model);
    } else if (obj.type === 'event_msg' && (payload.type === 'error' || payload.type === 'stream_error')) {
      errorCount += 1;
    } else if (!title && obj.type === 'response_item' && payload.type === 'message' && payload.role === 'user') {
      const text = Array.isArray(payload.content)
        ? payload.content.map((b) => (typeof b === 'string' ? b : b?.text || '')).join(' ')
        : String(payload.content || '');
      const clean = text.replace(/\s+/g, ' ').trim();
      if (clean && !clean.startsWith('# AGENTS.md') && !clean.startsWith('<environment_context>')) {
        title = clean.slice(0, 72);
      }
    }
  }
  return { requestedModel: model, servedModel: model, effort, turnCount, errorCount, swappedCount: 0, recentTps: null, title };
}

function summarizeClaudeTail(lines) {
  let model = '';
  let effort = '';
  let turnCount = 0;
  let errorCount = 0;
  let title = '';
  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type === 'assistant') {
      const msgModel = cleanStr(obj.message?.model);
      if (msgModel && msgModel !== '<synthetic>') model = msgModel;
      if (cleanStr(obj.perTurnEffort)) effort = cleanStr(obj.perTurnEffort);
      if (obj.message?.usage && msgModel !== '<synthetic>') turnCount += 1;
      if (obj.isApiErrorMessage === true || obj.error) errorCount += 1;
    } else if (!title && obj.type === 'user' && obj.isMeta !== true) {
      const content = obj.message?.content;
      const text = typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map((b) => (typeof b === 'string' ? b : b?.text || '')).join(' ')
          : '';
      const clean = text.replace(/\s+/g, ' ').trim();
      if (clean && !clean.startsWith('<system-reminder>')) title = clean.slice(0, 72);
    }
  }
  return { requestedModel: model, servedModel: model, effort, turnCount, errorCount, swappedCount: 0, recentTps: null, title };
}

function summarizeAgyTail(lines) {
  let model = '';
  let turnCount = 0;
  let errorCount = 0;
  let totalOut = 0;
  let totalDurMs = 0;
  let lastTs = null;
  let lastOut = 0;

  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const ts = Date.parse(obj.created_at || '');
    if (obj.type === 'PLANNER_RESPONSE') {
      if (cleanStr(obj.model)) model = cleanStr(obj.model);
      if (Number.isFinite(Number(obj.output_tokens))) {
        turnCount += 1;
        lastOut = Number(obj.output_tokens) || 0;
        lastTs = Number.isFinite(ts) ? ts : null;
      }
      if (/^(ERROR|FAILED)$/i.test(String(obj.status || ''))) errorCount += 1;
    } else if (lastTs !== null && Number.isFinite(ts) && ts > lastTs && lastOut > 0) {
      const dur = ts - lastTs;
      if (dur >= 100 && dur <= 180_000) {
        totalOut += lastOut;
        totalDurMs += dur;
      }
      lastTs = null;
      lastOut = 0;
    }
  }

  return {
    requestedModel: model,
    servedModel: model,
    effort: extractEffortFromModelId(model) || '',
    turnCount,
    errorCount,
    swappedCount: 0,
    recentTps: totalDurMs > 0 ? Math.round((totalOut / (totalDurMs / 1000)) * 10) / 10 : null,
    title: '',
  };
}

export function createOrcaContextDetector({
  home = homedir(),
  orcaBin = '',
  agyBin = 'agy',
  claudeDir = '',
  codexDir = '',
  agyDir = '',
  now = () => Date.now(),
  execFileFn = execFileAsync,
} = {}) {
  let resolvedOrca = resolveOrcaBin(orcaBin);
  let claudeRoot = resolveRoot(claudeDir, join(home, '.claude'), home);
  let codexRoot = resolveRoot(codexDir, join(home, '.codex'), home);
  const agyRoot = resolveRoot(agyDir, join(home, 'Library', 'Application Support', 'orca', 'agy-sessions'), home);
  const paneAccountsFile = join(home, 'Library', 'Application Support', 'orca', 'codex-pane-accounts.json');

  let accountsCache = { at: -Infinity, ttl: ACCOUNTS_TTL_MS, data: { byAgent: {}, byAccountId: {}, localProfiles: {} } };
  let modelsCache = { at: -Infinity, ttl: MODELS_TTL_MS, data: { codex: [], claude: [], agy: [] } };
  const codexHeadCache = new Map();
  const agyHeadCache = new Map();

  async function readAccounts({ force = false } = {}) {
    if (!force && now() - accountsCache.at < accountsCache.ttl) return accountsCache.data;
    let parsed = { byAgent: {}, byAccountId: {} };
    let ok = false;
    if (resolvedOrca) {
      try {
        const { stdout } = await execFileFn(resolvedOrca, ['account', 'list', '--json'], {
          timeout: CLI_TIMEOUT_MS,
          maxBuffer: MAX_CLI_BUFFER,
          encoding: 'utf8',
        });
        parsed = parseOrcaAccountsJson(stdout);
        ok = true;
      } catch {
        ok = false;
      }
    }
    const localProfiles = {};
    try {
      const raw = JSON.parse(await readFile(join(home, '.claude.json'), 'utf8'));
      const email = cleanStr(raw?.oauthAccount?.emailAddress);
      if (email) localProfiles.claude = { email, plan: cleanStr(raw?.oauthAccount?.organizationType) };
    } catch {
      // absent or unreadable
    }
    const data = { byAgent: parsed.byAgent, byAccountId: parsed.byAccountId, localProfiles };
    accountsCache = { at: now(), ttl: ok ? ACCOUNTS_TTL_MS : FAILURE_TTL_MS, data };
    return data;
  }

  async function fetchOrcaAgentModels(orcaAgentId, localKey) {
    if (!resolvedOrca) return [];
    try {
      const { stdout } = await execFileFn(resolvedOrca, ['agent', 'models', '--agent', orcaAgentId, '--json'], {
        timeout: CLI_TIMEOUT_MS,
        maxBuffer: MAX_CLI_BUFFER,
        encoding: 'utf8',
      });
      const j = JSON.parse(stdout);
      const list = j?.result?.models;
      return Array.isArray(list) ? normalizeCatalogModels(localKey, list) : [];
    } catch {
      return [];
    }
  }

  async function readModelCatalogs({ force = false } = {}) {
    if (!force && now() - modelsCache.at < modelsCache.ttl) return modelsCache.data;
    const [codex, agyFromOrca, claude] = await Promise.all([
      fetchOrcaAgentModels('codex', 'codex'),
      fetchOrcaAgentModels('antigravity', 'agy'),
      fetchOrcaAgentModels('claude', 'claude'),
    ]);

    let agy = agyFromOrca;
    if (agy.length === 0) {
      try {
        const candidateBins = [
          join(home, '.local', 'bin', 'agy'),
          '/opt/homebrew/bin/agy',
          '/usr/local/bin/agy',
          agyBin,
        ];
        const bin = candidateBins.find((b) => isAbsolute(b) && existsSync(b)) || agyBin;
        const { stdout } = await execFileFn(bin, ['models'], {
          timeout: CLI_TIMEOUT_MS,
          maxBuffer: MAX_CLI_BUFFER,
          encoding: 'utf8',
        });
        agy = parseAgyModelsText(stdout);
      } catch {
        agy = [];
      }
    }

    const anyOk = codex.length > 0 || agy.length > 0 || claude.length > 0;
    const catalogs = { codex, agy, claude };
    modelsCache = { at: now(), ttl: anyOk ? MODELS_TTL_MS : FAILURE_TTL_MS, data: catalogs };
    return catalogs;
  }

  async function readCliConfigDefaults() {
    let codex = { model: '', effort: '' };
    let claude = { model: '', modelRaw: '', effort: '' };
    try {
      const toml = await readFile(join(codexRoot, 'config.toml'), 'utf8');
      codex = parseCodexConfigToml(toml);
    } catch {
      // absent
    }
    try {
      const raw = JSON.parse(await readFile(join(claudeRoot, 'settings.json'), 'utf8'));
      const m = cleanStr(raw?.model);
      const e = cleanStr(raw?.effort || raw?.reasoningEffort);
      claude = { model: isPlaceholderModel(m) ? '' : m, modelRaw: m, effort: e };
    } catch {
      // absent
    }
    return { codex, claude };
  }

  async function readPaneAccountLabels(accounts) {
    try {
      const obj = JSON.parse(await readFile(paneAccountsFile, 'utf8'));
      const panes = obj && typeof obj.panes === 'object' ? obj.panes : {};
      const byId = accounts?.byAccountId || {};
      const out = {};
      for (const [k, val] of Object.entries(panes)) {
        if (typeof val === 'string' && val.trim()) out[k] = val.trim();
        else if (val && typeof val === 'object') {
          const mapped = val.accountId ? byId[val.accountId] : null;
          const label = cleanStr(mapped?.email || mapped?.label || val.email || val.label || val.name);
          if (label) out[k] = label;
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  async function scanClaudeSessions(cwd) {
    if (!cwd) return [];
    const allowedRoots = [join(claudeRoot, 'projects')];
    const out = [];
    for (const dirName of claudeProjectDirNames(cwd)) {
      const dir = join(claudeRoot, 'projects', dirName);
      const names = await readdir(dir).catch(() => []);
      for (const name of names) {
        if (!/\.jsonl$/i.test(name)) continue;
        const allowed = await isAllowedPath(join(dir, name), allowedRoots);
        if (!allowed) continue;
        const info = await stat(allowed).catch(() => null);
        if (!info?.isFile()) continue;
        out.push({
          id: name.replace(/\.jsonl$/i, ''),
          agent: 'claude',
          cwd,
          path: allowed,
          updatedAt: info.mtimeMs,
          matchesWorkspace: true,
        });
      }
      if (out.length > 0) break;
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
  }

  async function scanCodexSessions(cwd) {
    const floor = new Date(now() - MAX_CODEX_DAYS_LOOKBACK * 86_400_000);
    const floorKey = floor.getFullYear() * 10000 + (floor.getMonth() + 1) * 100 + floor.getDate();
    const root = join(codexRoot, 'sessions');
    const allowedRoots = [root];
    const out = [];
    const years = (await readdir(root, { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
      .map((e) => e.name);
    for (const y of years) {
      const months = (await readdir(join(root, y), { withFileTypes: true }).catch(() => []))
        .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
        .map((e) => e.name);
      for (const m of months) {
        const days = (await readdir(join(root, y, m), { withFileTypes: true }).catch(() => []))
          .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
          .map((e) => e.name);
        for (const d of days) {
          if (Number(y) * 10000 + Number(m) * 100 + Number(d) < floorKey) continue;
          const dir = join(root, y, m, d);
          const names = await readdir(dir).catch(() => []);
          for (const name of names) {
            if (!/\.jsonl$/i.test(name)) continue;
            const allowed = await isAllowedPath(join(dir, name), allowedRoots);
            if (!allowed) continue;
            let head = codexHeadCache.get(allowed);
            if (!head) {
              const raw = await readHead(allowed, 64 * 1024);
              const firstLine = raw.includes('\n') ? raw.slice(0, raw.indexOf('\n')) : raw;
              try {
                const obj = JSON.parse(firstLine);
                if (obj?.type === 'session_meta' && typeof obj.payload?.cwd === 'string') {
                  head = { cwd: obj.payload.cwd, id: cleanStr(obj.payload.id || obj.payload.session_id) };
                }
              } catch {
                head = null;
              }
              if (!head) continue;
              codexHeadCache.set(allowed, head);
            }
            if (cwd && !sameOrInside(head.cwd, cwd)) continue;
            const info = await stat(allowed).catch(() => null);
            if (!info?.isFile()) continue;
            out.push({
              id: head.id || name.replace(/\.jsonl$/i, ''),
              agent: 'codex',
              cwd: head.cwd,
              path: allowed,
              updatedAt: info.mtimeMs,
              matchesWorkspace: Boolean(cwd && sameOrInside(head.cwd, cwd)),
            });
          }
        }
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
  }

  async function scanAgySessions(cwd) {
    const allowedRoots = [agyRoot];
    const runDirs = await readdir(agyRoot, { withFileTypes: true }).catch(() => []);
    const out = [];
    for (const runEntry of runDirs) {
      if (!runEntry.isDirectory()) continue;
      const brainDir = join(agyRoot, runEntry.name, 'brain');
      const convDirs = await readdir(brainDir, { withFileTypes: true }).catch(() => []);
      for (const conv of convDirs) {
        if (!conv.isDirectory()) continue;
        const logsDir = join(brainDir, conv.name, '.system_generated', 'logs');
        let chosen = await isAllowedPath(join(logsDir, 'transcript_full.jsonl'), allowedRoots);
        if (!chosen) chosen = await isAllowedPath(join(logsDir, 'transcript.jsonl'), allowedRoots);
        if (!chosen) continue;
        let head = agyHeadCache.get(chosen);
        if (!head) {
          head = extractAgyMetaFromHead(await readHead(chosen, 96 * 1024));
          agyHeadCache.set(chosen, head);
        }
        if (cwd && (!head.cwd || !sameOrInside(head.cwd, cwd))) continue;
        const info = await stat(chosen).catch(() => null);
        if (!info?.isFile()) continue;
        out.push({
          id: conv.name,
          agent: 'agy',
          cwd: head.cwd,
          title: head.title,
          path: chosen,
          updatedAt: info.mtimeMs,
          matchesWorkspace: Boolean(cwd && head.cwd && sameOrInside(head.cwd, cwd)),
        });
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
  }

  function buildSubscriptions({ accounts, modelCatalogs, cliDefaults, targets, clis }) {
    return AGENT_META.map((meta) => {
      const acctSec = accounts.byAgent?.[meta.id] || {};
      const localProfile = accounts.localProfiles?.[meta.id] || null;
      const rawAccts = Array.isArray(acctSec.accounts) ? [...acctSec.accounts] : [];
      if (rawAccts.length === 0 && localProfile?.email) {
        rawAccts.push({
          id: 'local',
          email: localProfile.email,
          label: localProfile.email,
          authMethod: 'oauth',
          workspaceLabel: '',
          isSystem: true,
        });
      }

      const wsTarget = targets.find((t) => t.agent === meta.id && t.matchesWorkspace) || targets.find((t) => t.agent === meta.id) || null;
      const models = modelCatalogs[meta.id] || [];
      const primaryModels = models.filter((m) => m.primary);
      const cfgDef = meta.id === 'codex' ? cliDefaults.codex : meta.id === 'claude' ? cliDefaults.claude : { model: '', effort: 'low' };
      const defaultModel =
        (cfgDef.model && models.some((m) => m.id === cfgDef.model) ? cfgDef.model : '') ||
        models.find((m) => m.isDefault && m.primary)?.id ||
        primaryModels[0]?.id ||
        models[0]?.id ||
        cfgDef.model ||
        '';
      const defaultEffort = cfgDef.effort || 'low';
      const activeAccountId = acctSec.accountId || rawAccts[0]?.id || '';
      const activeAccountObj = rawAccts.find((a) => a.id === activeAccountId) || rawAccts[0] || null;
      const activeAccountLabel = activeAccountObj?.email || acctSec.email || localProfile?.email || '';

      return {
        id: meta.id,
        orcaAgentId: meta.orcaAgentId,
        name: meta.name,
        cliAvailable: Boolean(clis?.[meta.id]),
        signedIn: Boolean(acctSec.signedIn || rawAccts.length > 0 || localProfile?.email),
        rateLimitStatus: acctSec.rateLimitStatus || 'unknown',
        plan: acctSec.plan || localProfile?.plan || '',
        activeAccountId,
        activeAccountLabel,
        accounts: rawAccts,
        models,
        defaultModel,
        defaultEffort,
        workspaceModel: wsTarget?.requestedModel || '',
        workspaceEffort: wsTarget?.effort || '',
      };
    });
  }

  async function discoverActiveTargets({ workspace = null, liveAgents = [], clis = null, force = false } = {}) {
    const cwd = workspace?.path || '';
    const [accounts, modelCatalogs, cliDefaults, codexSessions, claudeSessions, agySessions] = await Promise.all([
      readAccounts({ force }),
      readModelCatalogs({ force }),
      readCliConfigDefaults(),
      scanCodexSessions(cwd).catch(() => []),
      scanClaudeSessions(cwd).catch(() => []),
      scanAgySessions(cwd).catch(() => []),
    ]);
    const paneAccounts = await readPaneAccountLabels(accounts);

    const runningMap = new Map();
    const paneBySession = new Map();
    for (const a of Array.isArray(liveAgents) ? liveAgents : []) {
      if (!a || typeof a !== 'object') continue;
      if (a.sessionId) {
        if (a.state === 'working' || a.state === 'blocked' || a.state === 'waiting') {
          runningMap.set(a.sessionId, a.state);
        }
        if (a.terminalId) paneBySession.set(a.sessionId, a.terminalId);
      }
    }

    const candidates = [...codexSessions, ...claudeSessions, ...agySessions]
      .sort((a, b) => {
        const aRun = runningMap.has(a.id);
        const bRun = runningMap.has(b.id);
        if (aRun !== bRun) return aRun ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      })
      .slice(0, 12);

    const targets = [];
    for (const sess of candidates) {
      const lines = await readTailLines(sess.path);
      const summary =
        sess.agent === 'claude'
          ? summarizeClaudeTail(lines)
          : sess.agent === 'agy'
            ? summarizeAgyTail(lines)
            : summarizeCodexTail(lines);

      const fallbackModel =
        sess.agent === 'codex' ? cliDefaults.codex.model : sess.agent === 'claude' ? cliDefaults.claude.model : '';
      const fallbackEffort =
        sess.agent === 'codex' ? cliDefaults.codex.effort : sess.agent === 'claude' ? cliDefaults.claude.effort : '';

      const requestedModel = summary.requestedModel || fallbackModel || '';
      const servedModel = summary.servedModel || requestedModel;
      const effort = summary.effort || fallbackEffort || '';
      const terminalId = paneBySession.get(sess.id) || null;
      const acctInfo = accounts.byAgent?.[sess.agent];
      const paneLabel = (terminalId && paneAccounts[terminalId]) || paneAccounts[sess.id] || '';
      const account = paneLabel || acctInfo?.email || accounts.localProfiles?.[sess.agent]?.email || '';
      const accountPlan = acctInfo?.plan || accounts.localProfiles?.[sess.agent]?.plan || '';

      targets.push({
        id: `${sess.agent}:${sess.id}`,
        sessionId: sess.id,
        agent: sess.agent,
        title: sess.title || summary.title || sess.id.slice(0, 16),
        terminalId,
        running: runningMap.has(sess.id),
        updatedAt: sess.updatedAt,
        matchesWorkspace: sess.matchesWorkspace,
        requestedModel,
        servedModel,
        modelLabel: formatModelLabel(requestedModel),
        effort,
        isOrchestrator: isOrchestratorModel(requestedModel),
        account,
        accountPlan,
        passive: {
          swappedCount: summary.swappedCount,
          recentTps: summary.recentTps,
          errorCount: summary.errorCount,
          turnCount: summary.turnCount,
        },
      });
    }

    const subscriptions = buildSubscriptions({ accounts, modelCatalogs, cliDefaults, targets, clis });

    const defaultTarget =
      targets.find((t) => t.matchesWorkspace && t.running) ||
      targets.find((t) => t.matchesWorkspace) ||
      targets[0] ||
      {
        id: 'default:codex',
        sessionId: null,
        agent: 'codex',
        title: 'Default Codex CLI',
        terminalId: null,
        running: false,
        updatedAt: 0,
        matchesWorkspace: false,
        requestedModel: subscriptions[0]?.defaultModel || cliDefaults.codex.model || '',
        servedModel: cliDefaults.codex.model || '',
        modelLabel: formatModelLabel(subscriptions[0]?.defaultModel || cliDefaults.codex.model || ''),
        effort: cliDefaults.codex.effort || 'low',
        isOrchestrator: false,
        account: accounts.byAgent?.codex?.email || '',
        accountPlan: accounts.byAgent?.codex?.plan || '',
        passive: { swappedCount: 0, recentTps: null, errorCount: 0, turnCount: 0 },
      };

    return {
      targets,
      defaultTarget,
      subscriptions,
      defaults: {
        codex: {
          model: subscriptions[0]?.defaultModel || '',
          effort: subscriptions[0]?.defaultEffort || 'low',
          account: accounts.byAgent?.codex?.email || '',
          accountPlan: accounts.byAgent?.codex?.plan || '',
        },
        claude: {
          model: subscriptions[2]?.defaultModel || '',
          modelRaw: cliDefaults.claude.modelRaw || '',
          effort: subscriptions[2]?.defaultEffort || 'low',
          account: accounts.byAgent?.claude?.email || accounts.localProfiles?.claude?.email || '',
          accountPlan: accounts.byAgent?.claude?.plan || accounts.localProfiles?.claude?.plan || '',
        },
        agy: {
          model: subscriptions[1]?.defaultModel || '',
          effort: subscriptions[1]?.defaultEffort || 'low',
          account: accounts.byAgent?.agy?.email || '',
          accountPlan: accounts.byAgent?.agy?.plan || '',
        },
      },
      modelCatalogs,
    };
  }

  async function selectAccount(agent, accountId) {
    const cleanAcct = cleanStr(accountId);
    if (!cleanAcct || cleanAcct.startsWith('-') || /[\x00-\x1f]/.test(cleanAcct)) {
      return { ok: false, error: 'invalid_account' };
    }
    const orcaAgentId = agent === 'agy' || agent === 'antigravity'
      ? 'antigravity'
      : agent === 'claude'
        ? 'claude'
        : agent === 'codex'
          ? 'codex'
          : null;
    if (!orcaAgentId) return { ok: false, error: 'invalid_agent' };
    if (!resolvedOrca) return { ok: false, error: 'orca_cli_unavailable' };
    try {
      await execFileFn(resolvedOrca, ['account', 'select', '--agent', orcaAgentId, '--account', cleanAcct, '--json'], {
        timeout: CLI_TIMEOUT_MS,
        maxBuffer: MAX_CLI_BUFFER,
        encoding: 'utf8',
      });
      accountsCache.at = -Infinity;
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.stderr || err?.message || 'account_select_failed').slice(0, 200) };
    }
  }

  return {
    setDirs({ claudeDir: nextClaude, codexDir: nextCodex } = {}) {
      if (nextClaude !== undefined) claudeRoot = resolveRoot(nextClaude, join(home, '.claude'), home);
      if (nextCodex !== undefined) codexRoot = resolveRoot(nextCodex, join(home, '.codex'), home);
    },
    discoverActiveTargets,
    readAccounts,
    readModelCatalogs,
    selectAccount,
  };
}
