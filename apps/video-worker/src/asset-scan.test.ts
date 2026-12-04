import assert from 'node:assert/strict';
import test from 'node:test';
import { ScannerUnavailableError, ScanRefusedError, type ScanVerdict } from '@avs/net';
import { runAssetScan, type AssetScanDeps, type ScanAsset } from './asset-scan';

function harness(opts: { asset?: ScanAsset | null; verdict?: ScanVerdict | Error; lastAttempt?: boolean } = {}) {
  const calls = {
    clean: [] as string[],
    infected: [] as [string, string][],
    failed: [] as [string, string][],
    deleted: [] as string[],
    audit: [] as unknown[][],
  };
  const deps: AssetScanDeps = {
    store: {
      get: async () => (opts.asset === undefined ? { id: 'a1', ownerId: 'u1', storageKey: 'u1/p1/x.png', scanStatus: 'PENDING' } : opts.asset),
      markClean: async (id) => void calls.clean.push(id),
      markInfected: async (id, sig) => void calls.infected.push([id, sig]),
      markFailed: async (id, r) => void calls.failed.push([id, r]),
      audit: async (...a) => void calls.audit.push(a),
    },
    open: async () =>
      (async function* () {
        yield Buffer.from('bytes');
      })(),
    deleteObject: async (key) => void calls.deleted.push(key),
    scan: async () => {
      const v = opts.verdict ?? { clean: true };
      if (v instanceof Error) throw v;
      return v;
    },
    lastAttempt: opts.lastAttempt ?? false,
  };
  return { deps, calls };
}

test('a clean file becomes usable', async () => {
  const { deps, calls } = harness();
  assert.equal(await runAssetScan('a1', deps), 'clean');
  assert.deepEqual(calls.clean, ['a1']);
  assert.equal(calls.deleted.length, 0);
});

test('an infected file is deleted from storage, marked and audited with the signature only', async () => {
  const { deps, calls } = harness({ verdict: { clean: false, signature: 'Win.Test.EICAR_HDB-1' } });
  assert.equal(await runAssetScan('a1', deps), 'infected');
  assert.deepEqual(calls.deleted, ['u1/p1/x.png']);
  assert.deepEqual(calls.infected, [['a1', 'Win.Test.EICAR_HDB-1']]);
  assert.deepEqual(calls.audit, [['u1', 'a1', 'malware_detected', { signature: 'Win.Test.EICAR_HDB-1' }]]);
  assert.equal(calls.clean.length, 0);
});

test('a refusal from the scanner (e.g. size limit) fails the asset at once, without retries', async () => {
  const { deps, calls } = harness({ verdict: new ScanRefusedError('Scanner refused the file: INSTREAM size limit exceeded. ERROR') });
  assert.equal(await runAssetScan('a1', deps), 'failed');
  assert.match(calls.failed[0]![1], /size limit/);
  assert.equal(calls.clean.length, 0);
});

test('an unreachable scanner is retried; on the last attempt the asset is marked FAILED (fail closed)', async () => {
  const down = new ScannerUnavailableError('Malware scanner unreachable: ECONNREFUSED');
  const early = harness({ verdict: down });
  await assert.rejects(runAssetScan('a1', early.deps), ScannerUnavailableError);
  assert.equal(early.calls.failed.length, 0, 'not yet: BullMQ retries');
  const last = harness({ verdict: down, lastAttempt: true });
  await assert.rejects(runAssetScan('a1', last.deps), ScannerUnavailableError);
  assert.equal(last.calls.failed.length, 1);
  assert.equal(last.calls.clean.length + early.calls.clean.length, 0);
});

test('assets that are not pending (already scanned, deleted, scanning off) are left alone', async () => {
  for (const asset of [
    null,
    { id: 'a1', ownerId: 'u1', storageKey: 'k', scanStatus: 'CLEAN' },
    { id: 'a1', ownerId: 'u1', storageKey: 'k', scanStatus: 'NOT_SCANNED' },
  ]) {
    const { deps, calls } = harness({ asset });
    assert.equal(await runAssetScan('a1', deps), 'skipped');
    assert.equal(calls.clean.length + calls.infected.length + calls.failed.length + calls.deleted.length, 0);
  }
});
