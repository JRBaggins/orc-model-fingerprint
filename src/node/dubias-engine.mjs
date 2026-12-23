// Dubias (lmfpd-sdk) engine wrapper with OS-cache management and atomic manual bank updates.
// Never triggers network downloads on module import or plugin activation.
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import {
  DEFAULT_DATA_URLS,
  generateChallenges as sdkGenerateChallenges,
  loadDetector,
  parseNumbers as sdkParseNumbers,
} from '../../vendor/lmfpd-sdk/index.js';

const MAX_BUNDLE_HEADER_BYTES = 8 * 1024 * 1024;
const CACHE_FILENAME = 'lmfpd-data.bin';

export function resolveDubiasCachePath({ home = homedir(), platform = process.platform, env = process.env } = {}) {
  if (platform === 'darwin') {
    return join(home, 'Library', 'Caches', 'orc-model-fingerprint', CACHE_FILENAME);
  }
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA && isAbsolute(env.LOCALAPPDATA)
      ? env.LOCALAPPDATA
      : join(home, 'AppData', 'Local');
    return join(base, 'orc-model-fingerprint', CACHE_FILENAME);
  }
  const base = env.XDG_CACHE_HOME && isAbsolute(env.XDG_CACHE_HOME)
    ? env.XDG_CACHE_HOME
    : join(home, '.cache');
  return join(base, 'orc-model-fingerprint', CACHE_FILENAME);
}

/**
 * Safely reads the embedded u32LE-length-prefixed `bundle.json` header from `lmfpd-data.bin`
 * without triggering network access or loading the full detector matrix into memory.
 */
export async function readCachedBundleHeader(cachePath) {
  let handle = null;
  try {
    const info = await stat(cachePath);
    if (!info.isFile() || info.size < 8) return null;
    handle = await open(cachePath, 'r');
    const lenBuf = Buffer.allocUnsafe(4);
    const lenRead = await handle.read(lenBuf, 0, 4, 0);
    if (lenRead.bytesRead !== 4) return null;
    const bundleLen = lenBuf.readUInt32LE(0);
    if (bundleLen < 2 || bundleLen > MAX_BUNDLE_HEADER_BYTES || 4 + bundleLen > info.size) {
      return null;
    }
    const jsonBuf = Buffer.allocUnsafe(bundleLen);
    let total = 0;
    while (total < bundleLen) {
      const { bytesRead } = await handle.read(jsonBuf, total, bundleLen - total, 4 + total);
      if (bytesRead <= 0) return null;
      total += bytesRead;
    }
    const bundle = JSON.parse(jsonBuf.toString('utf8'));
    if (!bundle || typeof bundle !== 'object' || !Array.isArray(bundle.models)) return null;
    const modelIds = bundle.models
      .map((m) => (typeof m === 'string' ? m : m?.id))
      .filter((id) => typeof id === 'string' && id.trim());
    return {
      builtAt: typeof bundle.built_at === 'string' ? bundle.built_at : null,
      schema: bundle.schema ?? null,
      modelCount: modelIds.length,
      modelIds,
      sizeBytes: info.size,
      updatedAt: info.mtimeMs,
    };
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

export function createDubiasEngine({
  home = homedir(),
  cachePath = null,
  dataUrls = DEFAULT_DATA_URLS,
  loadDetectorFn = loadDetector,
  now = () => Date.now(),
} = {}) {
  const resolvedCachePath = cachePath || resolveDubiasCachePath({ home });
  let detector = null;
  let cachedMeta = null;
  let loadPromise = null;
  let updating = false;
  let lastError = null;

  async function refreshMetaFromDisk() {
    const header = await readCachedBundleHeader(resolvedCachePath);
    if (header) cachedMeta = header;
    else cachedMeta = null;
    return cachedMeta;
  }

  async function getStatus() {
    if (!cachedMeta) await refreshMetaFromDisk();
    return {
      available: Boolean(detector || cachedMeta),
      loaded: Boolean(detector),
      updating,
      cachePath: resolvedCachePath,
      builtAt: detector?.builtAt ?? cachedMeta?.builtAt ?? null,
      modelCount: cachedMeta?.modelCount ?? 0,
      modelIds: cachedMeta?.modelIds ?? [],
      sizeBytes: cachedMeta?.sizeBytes ?? 0,
      updatedAt: cachedMeta?.updatedAt ?? null,
      lastError,
    };
  }

  async function ensureLoaded({ forceRefresh = false, onStatus } = {}) {
    if (!forceRefresh && detector) {
      if (!cachedMeta) await refreshMetaFromDisk();
      return detector;
    }

    if (forceRefresh) {
      if (loadPromise) await loadPromise.catch(() => {});
      updating = true;
      lastError = null;
      onStatus?.({ phase: 'updating_bank', message: 'Downloading latest Dubias reference bank...' });
      const tmpPath = `${resolvedCachePath}.refresh-${process.pid}-${now()}`;
      try {
        await mkdir(dirname(resolvedCachePath), { recursive: true });
        // Load into a temporary cache path so lmfpd-sdk awaits a fresh download
        // instead of stale-while-revalidate background refresh, preserving old cache on failure.
        const freshDetector = await loadDetectorFn({ source: dataUrls, cache: tmpPath, ttl: 0 });
        await rename(tmpPath, resolvedCachePath);
        detector = freshDetector;
        await refreshMetaFromDisk();
        lastError = null;
        return detector;
      } catch (err) {
        await rm(tmpPath, { force: true }).catch(() => {});
        lastError = String(err?.message || err || 'bank_download_failed');
        throw err;
      } finally {
        updating = false;
      }
    }

    if (!loadPromise) {
      loadPromise = (async () => {
        try {
          await refreshMetaFromDisk();
          if (!cachedMeta) {
            updating = true;
            onStatus?.({ phase: 'downloading_bank', message: 'Downloading Dubias reference bank (~7.5 MB)...' });
          }
          await mkdir(dirname(resolvedCachePath), { recursive: true });
          const loaded = await loadDetectorFn({ source: dataUrls, cache: resolvedCachePath, ttl: 86_400 });
          detector = loaded;
          await refreshMetaFromDisk();
          lastError = null;
          return loaded;
        } catch (err) {
          lastError = String(err?.message || err || 'bank_load_failed');
          throw err;
        } finally {
          updating = false;
          loadPromise = null;
        }
      })();
    }
    return loadPromise;
  }

  function generateChallenges(count = 3) {
    const safeCount = Math.max(1, Math.min(3, Number(count) || 3));
    return sdkGenerateChallenges(safeCount);
  }

  function parseNumbers(text) {
    return sdkParseNumbers(String(text ?? ''));
  }

  async function analyze(outputs, { strict = false, onStatus } = {}) {
    const det = await ensureLoaded({ onStatus });
    const analysis = det.analyze(outputs, { strict });
    return {
      analysis,
      bankModelIds: cachedMeta?.modelIds ?? [],
      builtAt: det.builtAt ?? cachedMeta?.builtAt ?? null,
    };
  }

  async function detectApi(config, { signal, onSample, onStatus } = {}) {
    const det = await ensureLoaded({ onStatus });
    const result = await det.detect(config, { signal, onSample });
    return {
      ...result,
      bankModelIds: cachedMeta?.modelIds ?? [],
      builtAt: det.builtAt ?? cachedMeta?.builtAt ?? null,
    };
  }

  return {
    getStatus,
    ensureLoaded,
    generateChallenges,
    parseNumbers,
    analyze,
    detectApi,
  };
}
