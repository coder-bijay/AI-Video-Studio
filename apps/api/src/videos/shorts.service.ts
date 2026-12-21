import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Asset, GenerationJob, PrismaClient, VideoShort } from '@uvs/database';
import type { ObjectStorage } from '@uvs/storage';
import { type CreateShort, type ShortJobPayload, VIDEO_JOBS } from '@uvs/validation';
import { sceneRange, SHORT_MAX_SECONDS } from '@uvs/video-core';
import { fileStem } from '../common/download.js';
import { AppError, conflict } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { QueueService } from '../infra/queue.service.js';
import { PRISMA, STORAGE } from '../infra/tokens.js';
import { toJobView } from '../jobs/jobs.service.js';

export const SHORT_ENTITY = 'video_short';
type ShortRow = VideoShort & { outputAsset: Asset | null };

/**
 * Vertical Shorts cut from a finished video. They are separate files to download: the video, its
 * checksum and its approval stay exactly as they were.
 */
@Injectable()
export class ShortsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    private readonly queues: QueueService,
  ) {}

  private async view(s: ShortRow, job: GenerationJob | null, stem: string) {
    const file = s.outputAsset?.status === 'READY' ? s.outputAsset : null;
    const name = `${stem}-short-${String(s.fromScene + 1)}-${String(s.toScene + 1)}.mp4`;
    return {
      id: s.id,
      videoId: s.videoId,
      title: s.title,
      fromScene: s.fromScene + 1,
      toScene: s.toScene + 1,
      startSec: s.startSec,
      endSec: s.endSec,
      checksum: s.checksum,
      sizeBytes: file?.sizeBytes ?? null,
      createdAt: s.createdAt.toISOString(),
      videoUrl: file ? await this.storage.presignDownload(file.storageKey) : null,
      downloadUrl: file
        ? await this.storage.presignDownload(file.storageKey, undefined, name)
        : null,
      job: job ? toJobView(job) : null,
    };
  }

  private async video(ownerId: string, videoId: string) {
    const video = assertFound(
      await this.prisma.video.findFirst({
        where: { id: videoId, ownerId },
        include: {
          scenes: { orderBy: { index: 'asc' } },
          contentItem: { select: { title: true } },
        },
      }),
      'Video',
    );
    return { video, stem: `${fileStem(video.contentItem.title)}-r${String(video.revision)}` };
  }

  async list(ownerId: string, videoId: string) {
    const { stem } = await this.video(ownerId, videoId);
    const shorts = await this.prisma.videoShort.findMany({
      where: { ownerId, videoId },
      include: { outputAsset: true },
      orderBy: { createdAt: 'desc' },
    });
    const jobs = await this.prisma.generationJob.findMany({
      where: { ownerId, entityType: SHORT_ENTITY, entityId: { in: shorts.map((s) => s.id) } },
    });
    return Promise.all(
      shorts.map((s) => this.view(s, jobs.find((j) => j.id === s.generationJobId) ?? null, stem)),
    );
  }

  /** 202. Queues one Short; one at a time per video, so two quick presses make one. */
  async create(ownerId: string, videoId: string, dto: CreateShort, requestId?: string) {
    const { video, stem } = await this.video(ownerId, videoId);
    if (video.status !== 'READY')
      throw conflict('VIDEO_NOT_READY', 'Shorts can be cut once the video is ready');
    const invalid = (code: string, message: string) =>
      new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
    const range = sceneRange(video.scenes, dto.fromScene - 1, dto.toScene - 1);
    if (!range)
      throw invalid(
        'SHORT_SCENES_INVALID',
        `Choose scenes between 1 and ${String(video.scenes.length)}`,
      );
    const length = range.end - range.start;
    if (length > SHORT_MAX_SECONDS)
      throw invalid(
        'SHORT_TOO_LONG',
        `These scenes last ${String(Math.ceil(length))} seconds; a Short can be ${String(SHORT_MAX_SECONDS)} at most. Choose fewer scenes.`,
      );
    const correlationId = requestId ?? randomUUID();
    const { short, job } = await this.prisma.$transaction(async (tx) => {
      // Holds the video's row, so a second request waits here and then sees the first one's job.
      await tx.$queryRaw`SELECT "id" FROM "Video" WHERE "id" = ${videoId}::uuid FOR UPDATE`;
      const siblings = await tx.videoShort.findMany({
        where: { ownerId, videoId },
        select: { id: true },
      });
      const busy = await tx.generationJob.count({
        where: {
          ownerId,
          entityType: SHORT_ENTITY,
          entityId: { in: siblings.map((s) => s.id) },
          status: { in: ['QUEUED', 'RUNNING'] },
        },
      });
      if (busy) throw conflict('SHORT_IN_PROGRESS', 'A Short of this video is already being made');
      const id = randomUUID();
      const job = await tx.generationJob.create({
        data: {
          ownerId,
          type: VIDEO_JOBS.short,
          entityType: SHORT_ENTITY,
          entityId: id,
          correlationId,
        },
      });
      const short = await tx.videoShort.create({
        data: {
          id,
          ownerId,
          videoId,
          title: dto.title,
          fromScene: dto.fromScene - 1,
          toScene: dto.toScene - 1,
          startSec: range.start,
          endSec: range.end,
          generationJobId: job.id,
        },
        include: { outputAsset: true },
      });
      return { short, job };
    });
    const payload: ShortJobPayload = {
      schemaVersion: 1,
      correlationId,
      ownerId,
      entityId: short.id,
      generationJobId: job.id,
      data: { shortId: short.id },
    };
    try {
      await this.queues.enqueue('render', VIDEO_JOBS.short, payload);
    } catch (err) {
      await this.prisma.generationJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', error: 'Could not be queued', finishedAt: new Date() },
      });
      throw err;
    }
    return this.view(short, job, stem);
  }

  /** Deletes a Short and its file. The video it came from is not touched. */
  async remove(ownerId: string, videoId: string, id: string): Promise<void> {
    const short = assertFound(
      await this.prisma.videoShort.findFirst({
        where: { id, videoId, ownerId },
        include: { outputAsset: true },
      }),
      'Short',
    );
    const active = await this.prisma.generationJob.count({
      where: {
        ownerId,
        entityType: SHORT_ENTITY,
        entityId: id,
        status: { in: ['QUEUED', 'RUNNING'] },
      },
    });
    if (active)
      throw conflict('SHORT_IN_PROGRESS', 'This Short is still being made; stop it first');
    await this.prisma.$transaction(async (tx) => {
      await tx.videoShort.delete({ where: { id } });
      if (short.outputAssetId)
        await tx.asset.update({
          where: { id: short.outputAssetId },
          data: { status: 'DELETED', deletedAt: new Date() },
        });
    });
    // If this fails, the retention sweep removes the file of a deleted asset later.
    if (short.outputAsset)
      await this.storage.delete(short.outputAsset.storageKey).catch(() => undefined);
  }
}
