/**
 * Phase 14 — scan one uploaded asset for malware (ClamAV) before it can be used.
 *
 *   PENDING ──clean──▶ CLEAN + confirmed (usable)
 *           ──found──▶ object deleted, INFECTED (never usable; audited with the signature name)
 *           ──scanner refused (size limit, error)──▶ FAILED (stays unusable; owner can re-upload)
 *           ──scanner unreachable──▶ retried with backoff; FAILED after the last attempt
 *
 * Fails closed: nothing but a definite clean verdict makes an upload usable. Assets that are not
 * PENDING (already scanned, deleted, or scanning off) are left alone, so a redelivered job is safe.
 */
import type { PrismaClient } from '@avs/database';
import { ScannerUnavailableError, ScanRefusedError, type ScanVerdict } from '@avs/net';

export interface ScanAsset {
  id: string;
  ownerId: string;
  storageKey: string;
  scanStatus: string;
}

export interface AssetScanStore {
  get(assetId: string): Promise<ScanAsset | null>;
  markClean(assetId: string): Promise<void>;
  markInfected(assetId: string, signature: string): Promise<void>;
  markFailed(assetId: string, reason: string): Promise<void>;
  audit(ownerId: string, assetId: string, action: string, detail: Record<string, unknown>): Promise<void>;
}

export interface AssetScanDeps {
  store: AssetScanStore;
  open(key: string): Promise<AsyncIterable<Uint8Array>>;
  deleteObject(key: string): Promise<void>;
  scan(data: AsyncIterable<Uint8Array>): Promise<ScanVerdict>;
  /** True on the job's final attempt: an unreachable scanner then marks the asset FAILED. */
  lastAttempt: boolean;
}

export type ScanOutcome = 'skipped' | 'clean' | 'infected' | 'failed';

export async function runAssetScan(assetId: string, deps: AssetScanDeps): Promise<ScanOutcome> {
  const asset = await deps.store.get(assetId);
  if (!asset || asset.scanStatus !== 'PENDING') return 'skipped';
  let verdict: ScanVerdict;
  try {
    verdict = await deps.scan(await deps.open(asset.storageKey));
  } catch (e) {
    if (e instanceof ScanRefusedError) {
      await deps.store.markFailed(asset.id, e.message);
      return 'failed';
    }
    if (deps.lastAttempt) await deps.store.markFailed(asset.id, e instanceof ScannerUnavailableError ? e.message : 'Malware scan failed');
    throw e;
  }
  if (verdict.clean) {
    await deps.store.markClean(asset.id);
    return 'clean';
  }
  // Object first: if the delete fails the job retries; the row stays unusable meanwhile.
  await deps.deleteObject(asset.storageKey);
  await deps.store.markInfected(asset.id, verdict.signature);
  await deps.store.audit(asset.ownerId, asset.id, 'malware_detected', { signature: verdict.signature });
  return 'infected';
}

export function prismaAssetScanStore(db: PrismaClient): AssetScanStore {
  // Every transition is guarded on PENDING, so a late or duplicate job never overrides a newer state.
  const move = (assetId: string, data: { scanStatus: 'CLEAN' | 'INFECTED' | 'FAILED'; confirmed: boolean; scanResult: string | null }) =>
    db.asset.updateMany({ where: { id: assetId, scanStatus: 'PENDING' }, data }).then(() => undefined);
  return {
    get: (assetId) => db.asset.findUnique({ where: { id: assetId }, select: { id: true, ownerId: true, storageKey: true, scanStatus: true } }),
    markClean: (assetId) => move(assetId, { scanStatus: 'CLEAN', confirmed: true, scanResult: null }),
    markInfected: (assetId, signature) => move(assetId, { scanStatus: 'INFECTED', confirmed: false, scanResult: signature.slice(0, 200) }),
    markFailed: (assetId, reason) => move(assetId, { scanStatus: 'FAILED', confirmed: false, scanResult: reason.slice(0, 500) }),
    async audit(ownerId, assetId, action, detail) {
      await db.auditEvent.create({ data: { ownerId, entityType: 'Asset', entityId: assetId, action, detail: detail as object } });
    },
  };
}
