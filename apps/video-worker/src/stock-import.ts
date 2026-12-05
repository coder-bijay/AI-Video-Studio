/**
 * Phase 8 — import one openly licensed stock image (Openverse) into the owner's media library.
 *
 *   look the work up by id (URL and licence come from Openverse, never from the browser)
 *   → SSRF-safe download, size-capped → magic-byte check (JPEG/PNG/WebP only)
 *   → row created unconfirmed → object stored → row confirmed with checksum + full provenance.
 *
 * Idempotent: a retry, or importing the same work into the same project again, returns the
 * existing asset. A crash between "stored" and "confirmed" leaves an unconfirmed row, which the
 * retention sweep removes together with its object.
 */
import { isPublicDomainWork, licenseLabel, type StockImage, type StockImageProvider } from '@avs/ai-core';
import type { Prisma, PrismaClient } from '@avs/database';
import type { ImportAssetPayload } from '@avs/shared-types';
import type { ScanVerdict } from '@avs/net';
import { sha256, sniffMime } from '@avs/storage';

export const STOCK_MAX_BYTES = 25 * 1024 * 1024;
const IMAGE_MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export interface StockAssetRow {
  ownerId: string;
  projectId: string;
  storageKey: string;
  mimeType: string;
  size: number;
  license: string;
  sourceUrl: string | null;
  tags: string[];
  generation: Record<string, unknown>;
}

export interface StockImportStore {
  projectOwned(ownerId: string, projectId: string): Promise<boolean>;
  /** A confirmed asset already imported from this work into this project. */
  existing(ownerId: string, projectId: string, externalId: string): Promise<string | null>;
  createPending(row: StockAssetRow & { scanStatus: 'NOT_SCANNED' | 'CLEAN' }): Promise<string>;
  confirm(assetId: string, checksum: string): Promise<void>;
}

export interface StockImportDeps {
  provider: StockImageProvider;
  download(url: string): Promise<Buffer>;
  keyFor(ownerId: string, projectId: string, ext: string): string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Malware scan (MALWARE_SCAN=clamav); omitted when scanning is off. */
  scan?(body: Uint8Array): Promise<ScanVerdict>;
  store: StockImportStore;
  progress?(pct: number, message: string): Promise<void>;
}

export class StockImportError extends Error {}

export function provenance(img: StockImage) {
  return {
    stock: {
      provider: img.provider,
      externalId: img.id,
      title: img.title,
      creator: img.creator,
      creatorUrl: img.creatorUrl,
      license: img.license,
      licenseVersion: img.licenseVersion,
      licenseUrl: img.licenseUrl,
      landingUrl: img.landingUrl,
      source: img.source,
      attribution: img.attribution,
      attributionRequired: img.attributionRequired,
    },
  };
}

export async function importStockImage(
  p: Pick<ImportAssetPayload, 'ownerId' | 'projectId' | 'externalId' | 'publicDomainOnly'>,
  deps: StockImportDeps,
): Promise<{ assetId: string; reused: boolean }> {
  if (!(await deps.store.projectOwned(p.ownerId, p.projectId))) throw new StockImportError('Project not found');
  const prior = await deps.store.existing(p.ownerId, p.projectId, p.externalId);
  if (prior) return { assetId: prior, reused: true };

  await deps.progress?.(10, 'Looking up the image');
  const img = await deps.provider.get(p.externalId);
  if (!img) throw new StockImportError('This image is no longer available, or its licence does not allow commercial use and changes');
  // Checked on the live record, not the search result: a licence can change after it was found.
  if (p.publicDomainOnly && !isPublicDomainWork(img)) throw new StockImportError('This image is not public domain from a curated source, so it was not used');

  await deps.progress?.(30, 'Downloading');
  const body = await deps.download(img.url);
  const mime = sniffMime(body.subarray(0, 16));
  const ext = mime ? IMAGE_MIME[mime] : undefined;
  if (!mime || !ext) throw new StockImportError('The downloaded file is not a JPEG, PNG or WebP image');
  if (deps.scan) {
    await deps.progress?.(50, 'Scanning for malware');
    const verdict = await deps.scan(body);
    if (!verdict.clean) throw new StockImportError(`The image was flagged by the malware scanner (${verdict.signature}) and was not imported`);
  }

  const key = deps.keyFor(p.ownerId, p.projectId, ext);
  const assetId = await deps.store.createPending({
    ownerId: p.ownerId,
    projectId: p.projectId,
    storageKey: key,
    mimeType: mime,
    size: body.length,
    license: licenseLabel(img.license, img.licenseVersion),
    sourceUrl: img.landingUrl ?? img.url,
    tags: ['stock', ...img.tags].slice(0, 20),
    generation: provenance(img),
    scanStatus: deps.scan ? 'CLEAN' : 'NOT_SCANNED',
  });
  await deps.progress?.(70, 'Saving to your library');
  await deps.put(key, body, mime);
  await deps.store.confirm(assetId, sha256(body));
  return { assetId, reused: false };
}

export function prismaStockImportStore(db: PrismaClient): StockImportStore {
  return {
    async projectOwned(ownerId, projectId) {
      return (await db.project.count({ where: { id: projectId, ownerId } })) > 0;
    },
    async existing(ownerId, projectId, externalId) {
      const a = await db.asset.findFirst({
        where: { ownerId, projectId, provider: 'openverse', confirmed: true, generation: { path: ['stock', 'externalId'], equals: externalId } },
        select: { id: true },
      });
      return a?.id ?? null;
    },
    async createPending(row) {
      const a = await db.asset.create({
        data: { ...row, type: 'IMAGE', checksum: '', confirmed: false, provider: 'openverse', generation: row.generation as Prisma.InputJsonValue },
        select: { id: true },
      });
      return a.id;
    },
    async confirm(assetId, checksum) {
      await db.asset.update({ where: { id: assetId }, data: { confirmed: true, checksum } });
    },
  };
}
