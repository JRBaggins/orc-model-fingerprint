// Pure formatting and escaping helpers shared by browser view modules and Node unit tests.

export function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtPct(v, digits = 1) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(digits)}%`;
}

export function fmtScore(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toFixed(3);
}

export function fmtDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1000) return `${Math.round(n)}ms`;
  return `${(n / 1000).toFixed(1)}s`;
}

export function fmtElapsedSeconds(startedAt, nowMs = Date.now()) {
  const ts = Number(startedAt);
  const now = Number(nowMs);
  if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(now)) return '0.0s';
  return `${(Math.max(0, now - ts) / 1000).toFixed(1)}s`;
}

export function fmtBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${Math.round(n)} B`;
}

export function fmtTime(tsMs, lang = 'en') {
  const n = Number(tsMs);
  if (!Number.isFinite(n) || n <= 0) return '—';
  try {
    return new Intl.DateTimeFormat(lang === 'zh-CN' ? 'zh-CN' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(n));
  } catch {
    return new Date(n).toISOString().slice(5, 16).replace('T', ' ');
  }
}

export function fmtTokens(usage) {
  if (!usage || typeof usage !== 'object') return '—';
  const i = Number(usage.inputTokens) || 0;
  const o = Number(usage.outputTokens) || 0;
  if (i <= 0 && o <= 0) return '—';
  const compact = (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v));
  return `${compact(i)} in / ${compact(o)} out`;
}

export function fmtRelativeAge(tsMs, nowMs = Date.now()) {
  const ts = Number(tsMs);
  const now = Number(nowMs);
  if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(now)) return '';
  const diff = Math.max(0, now - ts);
  if (diff < 60_000) return '<1m';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export function formatPlanLabel(plan) {
  const raw = String(plan ?? '').trim();
  if (!raw) return '';
  if (raw.toLowerCase() === 'prolite') return 'Pro Lite';
  return raw
    .split(/[_\-\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}
