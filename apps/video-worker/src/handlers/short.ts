import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type PrismaClient, recordUsage } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { InvalidPayloadError, type JobHandler, UnrecoverableError } from '@uvs/queue';
import { buildObjectKey, sha256 } from '@uvs/storage';
import { shortJobPayloadSchema } from '@uvs/validation';
import { cutShort, decodeCheck, FfmpegError, probe, validateOutput } from '@uvs/video-core';
import type { MediaStorage } from './media.js';

export interface ShortDeps {
  prisma: PrismaClient;
  storage: MediaStorage;
  logger: Logger;
  tempDir: string;
}

const TIMEOUT_MS = 10 * 60_000;
const even = (n: number) => 2 * Math.round(n / 2);

/** The file to cut from: the tallest frame, so an existing 9:16 file is used before a wide one. */
export function shortSource<T extends { width: number; height: number }>(files: T[]): T | null {
  return files.reduce<T | null>(
    (best, f) => (!best || f.height / f.width > best.height / best.width ? f : best),
    null,
  );
}

/**
 * video.short: cut a vertical Short from whole scenes of a finished video. A vertical source keeps
 * its size (under a strip when the Short has a title); a wide or square one is shown whole over a blurred copy of itself at 1080×1920.
 */
export function createShortHandler({ prisma, storage, logger, tempDir }: ShortDeps): JobHandler {
  return async (job, _token, signal) => {
    const parsed = shortJobPayloadSchema.safeParse(job.data);
    if (!parsed.success || !parsed.data.generationJobId)
      throw new InvalidPayloadError('Invalid video.short payload');
    const { ownerId, generationJobId, data } = parsed.data;
    const gj = await prisma.generationJob.findFirst({ where: { id: generationJobId, ownerId } });
    if (!gj || gj.status === 'CANCELLED' || gj.status === 'SUCCEEDED')
      return { skipped: gj?.status ?? 'missing' };

    const dir = join(tempDir, 'videos', `short_${data.shortId}`);
    /** Ends the job, unless the person stopped it meanwhile. */
    const fail = async (error: string): Promise<never> => {
      await prisma.generationJob.updateMany({
        where: { id: gj.id, status: { not: 'CANCELLED' } },
        data: { status: 'FAILED', error, finishedAt: new Date() },
      });
      throw new UnrecoverableError(error);
    };
    const short = await prisma.videoShort.findFirst({
      where: { id: data.shortId, ownerId },
      include: {
        video: {
          include: {
            outputAsset: true,
            formats: { include: { outputAsset: true } },
            contentItem: { select: { projectId: true } },
          },
        },
      },
    });
    if (!short) return fail('The Short no longer exists');
    const { video } = short;
    const settings = video.settings as { width: number; height: number; fps: number };
    const source = shortSource(
      [
        { asset: video.outputAsset, width: settings.width, height: settings.height },
        ...video.formats.map((f) => ({ asset: f.outputAsset, width: f.width, height: f.height })),
      ].flatMap((f) => (f.asset?.status === 'READY' ? [{ ...f, asset: f.asset }] : [])),
    );
    if (!source) return fail('The video file is no longer available');

    const started = await prisma.generationJob.updateMany({
      where: { id: gj.id, status: { not: 'CANCELLED' } },
      data: {
        status: 'RUNNING',
        progress: 10,
        attempts: { increment: 1 },
        startedAt: gj.startedAt ?? new Date(),
        provider: 'ffmpeg',
      },
    });
    if (!started.count) return { skipped: 'CANCELLED' };
    const begun = Date.now();
    const vertical = source.height / source.width >= 1.7;
    const width = vertical ? even(source.width) : 1080;
    const height = vertical ? even(source.height) : 1920;
    const durationSec = short.endSec - short.startSec;
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'source.mp4'), await storage.getBytes(source.asset.storageKey));
      await cutShort(
        {
          source: 'source.mp4',
          out: 'short.mp4',
          dir,
          start: short.startSec,
          end: short.endSec,
          width,
          height,
          fps: settings.fps,
          mode: !vertical ? 'BLUR_FILL' : short.title ? 'TITLE_STRIP' : 'COVER',
          title: short.title,
        },
        { signal, timeoutMs: TIMEOUT_MS },
      );
      const file = join(dir, 'short.mp4');
      const result = validateOutput(
        await probe(file),
        {
          width,
          height,
          fps: settings.fps,
          durationSec,
          cues: [],
          // The text was placed, and checked, when the video was rendered.
          margins: null,
        },
        await decodeCheck(file),
      );
      if (!result.passed)
        return await fail(
          `The Short failed technical checks: ${result.checks
            .filter((c) => !c.passed)
            .map((c) => c.name)
            .join(', ')}`,
        );
      const now = await prisma.generationJob.findFirst({
        where: { id: gj.id },
        select: { status: true },
      });
      if (now?.status === 'CANCELLED') return { skipped: 'CANCELLED' };

      const bytes = new Uint8Array(await readFile(file));
      const checksum = sha256(bytes);
      const projectId = video.contentItem.projectId;
      const storageKey = buildObjectKey({ ownerId, projectId, kind: 'video', extension: 'mp4' });
      await storage.put(storageKey, bytes, 'video/mp4');
      await prisma.$transaction(async (tx) => {
        const asset = await tx.asset.create({
          data: {
            ownerId,
            projectId,
            contentItemId: video.contentItemId,
            kind: 'VIDEO',
            origin: 'GENERATED',
            status: 'READY',
            storageKey,
            mimeType: 'video/mp4',
            sizeBytes: bytes.byteLength,
            checksum,
            title: `Short · ${short.title || `revision ${String(video.revision)}`}`,
            tags: ['short', video.language],
            durationSec,
            width,
            height,
            language: video.language,
            provider: 'uvs',
            model: 'ffmpeg-short-1',
            license: 'Rendered from this project’s assets; check each source asset’s licence',
            generationJobId: gj.id,
            metadata: { videoId: video.id, revision: video.revision, shortId: short.id },
          },
        });
        await tx.videoShort.update({
          where: { id: short.id },
          data: { outputAssetId: asset.id, checksum },
        });
        await tx.generationJob.update({
          where: { id: gj.id },
          data: { status: 'SUCCEEDED', progress: 100, error: null, finishedAt: new Date() },
        });
      });
      await recordUsage(
        prisma,
        {
          ownerId,
          kind: 'RENDER',
          provider: 'ffmpeg',
          model: 'SHORT',
          quantity: Math.round((Date.now() - begun) / 10) / 100,
          unit: 'seconds',
          projectId,
          contentItemId: video.contentItemId,
          generationJobId: gj.id,
        },
        (err) => {
          logger.warn({ err: (err as Error).message }, 'usage not recorded');
        },
      );
      logger.info({ shortId: short.id, videoId: video.id, durationSec }, 'short made');
      return { shortId: short.id, checksum };
    } catch (err) {
      if (err instanceof UnrecoverableError) throw err;
      logger.warn(
        {
          shortId: short.id,
          err:
            err instanceof FfmpegError
              ? { message: err.message, stderr: err.stderr.slice(-1500) }
              : err,
        },
        'short attempt failed',
      );
      const message = 'The Short could not be made';
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) return await fail(message);
      await prisma.generationJob.update({ where: { id: gj.id }, data: { error: message } });
      throw new Error(message, { cause: err });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
