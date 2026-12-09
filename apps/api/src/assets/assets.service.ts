import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Asset, Prisma, PrismaClient } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { buildObjectKey, DEFAULT_UPLOAD_TTL_SEC, type ObjectStorage, sha256 } from '@uvs/storage';
import {
  type AnalyseJobPayload,
  type CreateUpload,
  type ListAssetsQuery,
  rhythmOf,
  type UpdateAsset,
  VIDEO_JOBS,
} from '@uvs/validation';
import { pngSize, SNIFF_BYTES, sniffMime, UPLOAD_TYPES, wavDuration } from '@uvs/video-core';
import { pageArgs, paginated } from '../common/pagination.js';
import { AppError, conflict } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { ContentItemsService } from '../content-items/content-items.service.js';
import { QueueService } from '../infra/queue.service.js';
import { LOGGER, PRISMA, STORAGE } from '../infra/tokens.js';
import { ProjectsService } from '../projects/projects.service.js';

const unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);
/** Checksums are computed in the API only for files small enough to read quickly. */
const CHECKSUM_MAX_BYTES = 25 * 1024 * 1024;

export type AssetView = ReturnType<typeof toAssetView> & { previewUrl: string | null };

export const toAssetView = (a: Asset) => ({
  id: a.id,
  kind: a.kind,
  origin: a.origin,
  status: a.status,
  title: a.title,
  filename: a.filename,
  mimeType: a.mimeType,
  sizeBytes: a.sizeBytes,
  checksum: a.checksum,
  tags: a.tags,
  durationSec: a.durationSec,
  width: a.width,
  height: a.height,
  language: a.language,
  projectId: a.projectId,
  contentItemId: a.contentItemId,
  provenance: {
    provider: a.provider,
    model: a.model,
    prompt: a.prompt,
    voiceId: a.voiceId,
    license: a.license,
    sourceUrl: a.sourceUrl,
    attribution: a.attribution,
    generationJobId: a.generationJobId,
  },
  /** Editing rhythm measured from an uploaded video (P24-03); null for other kinds. */
  analysis: a.kind === 'VIDEO' ? rhythmOf(a.metadata) : null,
  createdAt: a.createdAt.toISOString(),
});

@Injectable()
export class AssetsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    private readonly projects: ProjectsService,
    private readonly items: ContentItemsService,
    private readonly queues: QueueService,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /**
   * Queues the video worker to measure an uploaded video: its true length and size, and its cut
   * rhythm for reference-based editing (P24-03). A queue outage never fails the upload; the
   * analysis can be asked for again.
   */
  async analyse(ownerId: string, id: string, requestId?: string): Promise<AssetView> {
    const asset = await this.getOwned(ownerId, id);
    if (asset.kind !== 'VIDEO' || asset.status !== 'READY')
      throw conflict('NOT_A_VIDEO', 'Only an uploaded, ready video can be analysed');
    return this.withPreview(await this.queueAnalysis(asset, requestId, true));
  }

  private async queueAnalysis(asset: Asset, requestId?: string, strict = false): Promise<Asset> {
    const meta = (asset.metadata ?? {}) as Record<string, unknown>;
    const setStatus = (rhythmStatus: 'PENDING' | 'FAILED', rhythmError?: string) =>
      this.prisma.asset.update({
        where: { id: asset.id },
        data: { metadata: { ...meta, rhythmStatus, rhythmError } },
      });
    try {
      const payload: AnalyseJobPayload = {
        schemaVersion: 1,
        correlationId: requestId ?? randomUUID(),
        ownerId: asset.ownerId,
        entityId: asset.id,
        data: { assetId: asset.id },
      };
      await this.queues.enqueue('video', VIDEO_JOBS.analyse, payload, {
        jobId: `${VIDEO_JOBS.analyse}__${asset.id}__${String(Date.now())}`.replace(/:/g, '_'),
      });
    } catch (err) {
      this.logger.warn({ assetId: asset.id }, 'could not queue video analysis');
      if (strict) throw err;
      return setStatus('FAILED', 'Analysis could not be started. Try again.');
    }
    return setStatus('PENDING');
  }

  /** Private bucket: the browser only gets short-lived signed URLs, never keys or credentials. */
  async withPreview(a: Asset): Promise<AssetView> {
    return {
      ...toAssetView(a),
      previewUrl: a.status === 'READY' ? await this.storage.presignDownload(a.storageKey) : null,
    };
  }

  async getOwned(ownerId: string, id: string): Promise<Asset> {
    return assertFound(
      await this.prisma.asset.findFirst({ where: { id, ownerId, deletedAt: null } }),
      'Asset',
    );
  }

  /** Step 1: record the pending asset and hand out a signed PUT URL (P08-BE-01). */
  async createUpload(ownerId: string, dto: CreateUpload) {
    const type = UPLOAD_TYPES[dto.mimeType];
    if (dto.sizeBytes > type.maxBytes)
      throw unprocessable(
        'FILE_TOO_LARGE',
        `${dto.mimeType} files can be at most ${String(Math.round(type.maxBytes / 1024 / 1024))} MB`,
      );
    let projectId = dto.projectId ?? null;
    if (dto.contentItemId) {
      const item = await this.items.get(ownerId, dto.contentItemId);
      if (projectId && projectId !== item.projectId)
        throw unprocessable('PROJECT_MISMATCH', 'The content item belongs to another project');
      projectId = item.projectId;
    } else if (projectId) await this.projects.get(ownerId, projectId);

    const storageKey = buildObjectKey({
      ownerId,
      projectId: projectId ?? undefined,
      kind: 'uploads',
      extension: type.extension,
    });
    const asset = await this.prisma.asset.create({
      data: {
        ownerId,
        projectId,
        contentItemId: dto.contentItemId ?? null,
        kind: type.kind,
        origin: 'UPLOADED',
        status: 'PENDING_UPLOAD',
        storageKey,
        mimeType: dto.mimeType,
        sizeBytes: dto.sizeBytes,
        title: dto.title ?? dto.filename.replace(/\.[^.]+$/, ''),
        filename: dto.filename,
        tags: dto.tags,
        license: dto.license,
        sourceUrl: dto.sourceUrl ?? null,
        attribution: dto.attribution ?? null,
      },
    });
    const url = await this.storage.presignUpload(storageKey, dto.mimeType, DEFAULT_UPLOAD_TTL_SEC);
    return {
      asset: toAssetView(asset),
      upload: {
        url,
        method: 'PUT' as const,
        headers: { 'content-type': dto.mimeType },
        expiresAt: new Date(Date.now() + DEFAULT_UPLOAD_TTL_SEC * 1000).toISOString(),
      },
    };
  }

  /**
   * Step 2: check what actually arrived. The size must match what was declared and the file's
   * own bytes must match its type; anything else is deleted and the asset marked FAILED.
   */
  async confirm(ownerId: string, assetId: string) {
    const asset = await this.getOwned(ownerId, assetId);
    if (asset.status === 'READY') return this.withPreview(asset);
    if (asset.status !== 'PENDING_UPLOAD')
      throw conflict('ASSET_NOT_PENDING', 'This upload can no longer be confirmed');
    const head = await this.storage.head(asset.storageKey);
    if (!head) throw conflict('UPLOAD_MISSING', 'The file has not been uploaded yet');

    const reject = async (code: string, message: string): Promise<never> => {
      await this.storage.delete(asset.storageKey).catch(() => undefined);
      await this.prisma.asset.update({ where: { id: asset.id }, data: { status: 'FAILED' } });
      throw unprocessable(code, message);
    };
    const type = UPLOAD_TYPES[asset.mimeType as keyof typeof UPLOAD_TYPES];
    if (head.size !== asset.sizeBytes || head.size > type.maxBytes)
      return reject('FILE_SIZE_MISMATCH', 'The uploaded file is not the size that was declared');
    const first = await this.storage.getRange(asset.storageKey, Math.max(SNIFF_BYTES, 64));
    if (sniffMime(first) !== asset.mimeType)
      return reject('FILE_TYPE_MISMATCH', `The file's contents are not ${asset.mimeType}`);

    const checksum =
      head.size <= CHECKSUM_MAX_BYTES
        ? sha256(await this.storage.getBytes(asset.storageKey))
        : null;
    const size = asset.mimeType === 'image/png' ? pngSize(first) : null;
    const duration = asset.mimeType === 'audio/wav' ? wavDuration(first) : null;
    const ready = await this.prisma.asset.update({
      where: { id: asset.id },
      data: {
        status: 'READY',
        checksum,
        width: size?.width ?? null,
        height: size?.height ?? null,
        durationSec: duration,
      },
    });
    return this.withPreview(ready.kind === 'VIDEO' ? await this.queueAnalysis(ready) : ready);
  }

  async list(ownerId: string, q: ListAssetsQuery) {
    const where: Prisma.AssetWhereInput = {
      ownerId,
      status: 'READY',
      deletedAt: null,
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.origin ? { origin: q.origin } : {}),
      ...(q.projectId ? { projectId: q.projectId } : {}),
      ...(q.contentItemId ? { contentItemId: q.contentItemId } : {}),
      ...(q.tag ? { tags: { has: q.tag } } : {}),
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.asset.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
      this.prisma.asset.count({ where }),
    ]);
    return paginated(await Promise.all(rows.map((a) => this.withPreview(a))), total, q);
  }

  async get(ownerId: string, id: string) {
    const asset = await this.getOwned(ownerId, id);
    const usedBy = await this.prisma.mediaSelection.findMany({
      where: { ownerId, assetId: id },
      select: { scriptVersionId: true, sceneIndex: true, role: true },
    });
    return {
      ...(await this.withPreview(asset)),
      downloadUrl:
        asset.status === 'READY'
          ? await this.storage.presignDownload(
              asset.storageKey,
              undefined,
              asset.filename ?? asset.title,
            )
          : null,
      usedBy,
    };
  }

  async update(ownerId: string, id: string, dto: UpdateAsset) {
    await this.getOwned(ownerId, id);
    const updated = await this.prisma.asset.update({ where: { id }, data: dto });
    return this.withPreview(updated);
  }

  /** Assets in use by a script version are kept; others are removed from storage. */
  async remove(ownerId: string, id: string) {
    const asset = await this.getOwned(ownerId, id);
    const used = await this.prisma.mediaSelection.count({ where: { ownerId, assetId: id } });
    if (used)
      throw conflict(
        'ASSET_IN_USE',
        `This asset is used in ${String(used)} scene(s); replace it there first`,
      );
    await this.storage.delete(asset.storageKey).catch(() => undefined);
    await this.prisma.asset.update({
      where: { id },
      data: { status: 'DELETED', deletedAt: new Date() },
    });
  }
}
