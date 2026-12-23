import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createDubiasEngine, readCachedBundleHeader, resolveDubiasCachePath } from '../src/node/dubias-engine.mjs';
import { createTraceOneEngine } from '../src/node/traceone-engine.mjs';

test('TraceOne engine loads real Codex and Gemini banks, strips (Low) labels, and exposes softmax shares', async () => {
  const core = JSON.parse(
    await readFile(new URL('../vendor/traceone/data/pairs48-v1-core.json', import.meta.url), 'utf8')
  );
  const dummyUnknown = JSON.stringify(Array.from({ length: 48 }, (_, i) => [core.ranges[i][0], `ZzzUnknownBrand${i}`]));

  const t1 = createTraceOneEngine();
  const codexRes = await t1.analyze({ text: dummyUnknown, platform: 'codex' });
  assert.equal(codexRes.label, null);
  assert.equal(codexRes.candidates.length, 10);
  const shareSum = codexRes.candidates.reduce((s, c) => s + c.relativeShare, 0);
  assert.ok(Math.abs(shareSum - 1) < 1e-6);

  const agyRes = await t1.analyze({ text: dummyUnknown, platform: 'antigravity' });
  assert.equal(agyRes.label, null);
  assert.equal(agyRes.candidates.length, 6);
  const neon = agyRes.candidates.find((c) => c.model === 'gemini-4-neon-low');
  assert.equal(neon.displayName, 'Gemini 4 Neon');
});

test('Dubias engine exposes challenge generation, number parsing, cache header reading, and atomic update', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fp-dubias-test-'));
  try {
    const cachePath = join(dir, 'lmfpd-data.bin');
    const bundleJson = JSON.stringify({
      schema: 'bundle-v1',
      built_at: '2026-12-20T00:00:00Z',
      models: [{ id: 'gpt-6.2-astra' }, { id: 'claude-opus-5.5' }],
    });
    const bundleBuf = Buffer.from(bundleJson, 'utf8');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(bundleBuf.length, 0);
    await writeFile(cachePath, Buffer.concat([lenBuf, bundleBuf, Buffer.from('mockdet')]));

    const header = await readCachedBundleHeader(cachePath);
    assert.equal(header.modelCount, 2);
    assert.deepEqual(header.modelIds, ['gpt-6.2-astra', 'claude-opus-5.5']);

    const seenCachePaths = [];
    const engine = createDubiasEngine({
      cachePath,
      loadDetectorFn: async ({ cache }) => {
        seenCachePaths.push(cache);
        await writeFile(cache, Buffer.concat([lenBuf, bundleBuf, Buffer.from('newdet')]));
        return {
          builtAt: '2026-12-22T00:00:00Z',
          analyze: () => ({ decision: 'scored', prediction: 'gpt-6.2-astra', probability: 0.9, used_outputs: 3, results: [] }),
        };
      },
    });

    assert.equal(engine.generateChallenges(3).length, 3);
    assert.equal(engine.parseNumbers('10, 22, 305, 999').length, 3);
    await engine.ensureLoaded({ forceRefresh: true });
    assert.match(seenCachePaths[0], /\.refresh-/);
    assert.equal((await engine.getStatus()).loaded, true);
    assert.ok(resolveDubiasCachePath({ home: '/home/u', platform: 'linux', env: {} }).includes('.cache/orc-model-fingerprint'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
