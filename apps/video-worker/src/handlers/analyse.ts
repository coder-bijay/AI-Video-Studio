import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Prisma, PrismaClient } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { type JobHandler, UnrecoverableError } from '@uvs/queue';
import { analyseJobPayloadSchema } from '@uvs/validation';
import { analyseVideo, type VideoRhythm } from '@uvs/video-core';
import type { MediaStorage } from './media.js';

export interface AnalyseDeps {
  prisma: PrismaClient;
  storage: MediaStorage;
  logger: Logger;
  tempDir: string;
  /** Replaceable in tests. */
  analyse?: (file: string, signal?: AbortSignal) => Promise<VideoRhythm>;
}

const ANALYSE_TIMEOUT_MS = 120_000;

/**
 * Measures an uploaded video (P24-03): its length, frame and cut rhythm. The numbers are written to
 * the asset (duration, size, `metadata.rhythm`) so footage videos get true clip lengths and a
 * reference video's pacing can be followed. The file itself is only read, never changed or reused.
 */
export function createAnalyseHandler({
  prisma,
  storage,
  logger,
  tempDir,
  analyse = (file, signal) => analyseVideo(file, { signal, timeoutMs: ANALYSE_TIMEOUT_MS }),
}: AnalyseDeps): JobHandler {
  return async (job) => {
    const parsed = analyseJobPayloadSchema.safeParse(job.data);
    if (!parsed.success) throw new UnrecoverableError('Invalid analyse payload');
    const { ownerId, data } = parsed.data;
    const asset = await prisma.asset.findFirst({
      where: { id: data.assetId, ownerId, deletedAt: null, status: 'READY', kind: 'VIDEO' },
    });
    if (!asset) return { skipped: 'asset not found' };

    const meta = (asset.metadata ?? {}) as Record<string, unknown>;
    const save = (extra: Record<string, unknown>, fields: Prisma.AssetUpdateInput = {}) =>
      prisma.asset.update({
        where: { id: asset.id },
        data: { ...fields, metadata: { ...meta, ...extra } as Prisma.InputJsonValue },
      });

    const dir = join(tempDir, 'analyse', asset.id);
    try {
      await mkdir(dir, { recursive: true });
      const file = join(dir, 'input');
      await writeFile(file, await storage.getBytes(asset.storageKey));
      const rhythm = await analyse(file);
      await save(
        { rhythmStatus: 'READY', rhythm, rhythmError: undefined },
        { durationSec: rhythm.durationSec, width: rhythm.width, height: rhythm.height },
      );
      logger.info(
        { assetId: asset.id, shots: rhythm.shotLengths.length, pace: rhythm.pace },
        'video analysed',
      );
      await job.updateProgress(100);
      return { shots: rhythm.shotLengths.length };
    } catch (err) {
      const reason = (err as Error).message.slice(0, 300);
      logger.warn({ assetId: asset.id, reason }, 'video analysis failed');
      // A file FFmpeg cannot read will not improve on retry.
      await save({ rhythmStatus: 'FAILED', rhythmError: 'This video could not be read' });
      throw new UnrecoverableError(reason);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
