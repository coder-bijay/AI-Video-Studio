import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Approval, Asset, PrismaClient, Video, VideoFormat, VideoScene } from '@uvs/database';
import type { ObjectStorage } from '@uvs/storage';
import {
  OUTPUT_PRESETS,
  type RenderJobPayload,
  projectSettingsSchema,
  type RenderVideo,
  VIDEO_JOBS,
  type Watermark,
} from '@uvs/validation';
import { activeApproval, approvalState, toApprovalView } from '../approvals/approval-state.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { vttToSrt } from '@uvs/video-core';
import { fileStem } from '../common/download.js';
import { AppError, conflict } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { QueueService } from '../infra/queue.service.js';
import { PRISMA, STORAGE } from '../infra/tokens.js';
import { toJobView } from '../jobs/jobs.service.js';
import { MediaService } from '../media/media.service.js';
import { cancelPendingPublishes } from '../publishing/pending.js';

export const VIDEO_ENTITY = 'video';
const unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);

type FormatWithAssets = VideoFormat & { outputAsset: Asset; posterAsset: Asset | null };
type VideoWithAssets = Video & {
  outputAsset: Asset | null;
  posterAsset: Asset | null;
  thumbnailAsset: Asset | null;
  subtitleAsset: Asset | null;
  formats: FormatWithAssets[];
};
const WITH_ASSETS = {
  outputAsset: true,
  posterAsset: true,
  thumbnailAsset: true,
  subtitleAsset: true,
  formats: { include: { outputAsset: true, posterAsset: true }, orderBy: { createdAt: 'asc' } },
} as const;

@Injectable()
export class VideosService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly media: MediaService,
    private readonly queues: QueueService,
  ) {}

  options() {
    return {
      aiAnimation: !!this.config.MOTION_PROVIDER,
      aiAnimationProvider: this.config.MOTION_PROVIDER ?? null,
      outputs: OUTPUT_PRESETS,
      fps: [24, 25, 30],
      defaults: {
        output: 'portrait-1080',
        fps: 30,
        burnSubtitles: true,
        highlightWords: true,
        showTitle: true,
        music: true,
        musicVolume: 0.35,
        soundEffects: true,
        song: false,
      },
    };
  }

  private sign = (a: Asset | null | undefined, filename?: string) =>
    a && a.status === 'READY'
      ? this.storage.presignDownload(a.storageKey, undefined, filename)
      : Promise.resolve(null);

  private async view(v: VideoWithAssets, stem = `video-r${String(v.revision)}`) {
    return {
      id: v.id,
      contentItemId: v.contentItemId,
      scriptVersionId: v.scriptVersionId,
      revision: v.revision,
      language: v.language,
      mode: v.mode,
      status: v.status,
      settings: v.settings,
      checksum: v.checksum,
      durationSec: v.durationSec,
      sizeBytes: v.sizeBytes,
      validation: v.validation,
      error: v.error,
      createdAt: v.createdAt.toISOString(),
      completedAt: v.completedAt?.toISOString() ?? null,
      videoUrl: await this.sign(v.outputAsset),
      posterUrl: await this.sign(v.posterAsset),
      /** The designed thumbnail (P24-06), used for YouTube unless another image is chosen. */
      thumbnailUrl: await this.sign(v.thumbnailAsset),
      thumbnailAssetId: v.thumbnailAssetId,
      subtitlesUrl: await this.sign(v.subtitleAsset),
      // Extra formats of this revision; each file has its own checksum and is approved together.
      formats: await Promise.all(
        v.formats.map(async (f) => ({
          preset: f.preset,
          width: f.width,
          height: f.height,
          checksum: f.checksum,
          durationSec: f.durationSec,
          sizeBytes: f.sizeBytes,
          videoUrl: await this.sign(f.outputAsset),
          posterUrl: await this.sign(f.posterAsset),
          downloadUrl: await this.sign(f.outputAsset, `${stem}-${f.preset}.mp4`),
        })),
      ),
    };
  }

  /** Review state of each video, given all of an item's videos and approvals. */
  private review(v: Video, all: Pick<Video, 'revision' | 'status'>[], approvals: Approval[]) {
    const newer = all.some((x) => x.revision > v.revision && x.status !== 'FAILED');
    const active = activeApproval(v, approvals);
    return {
      state: approvalState(v, approvals, newer),
      approval: active ? toApprovalView(active) : null,
    };
  }

  /**
   * 202. Freezes the version's current media choices into a new revision and queues the render.
   * Earlier revisions are never changed (AC-09.4).
   */
  /**
   * The render's own watermark, or the project's default when the render leaves it out (so
   * autopilot videos carry it too). A logo must be the owner's own ready image.
   */
  private async projectSettings(ownerId: string, projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ownerId },
      select: { settings: true },
    });
    const settings = projectSettingsSchema.safeParse(project?.settings ?? {});
    return settings.success ? settings.data : null;
  }

  private async watermarkFor(
    ownerId: string,
    projectId: string,
    chosen: Watermark | null | undefined,
  ): Promise<Watermark | null> {
    let watermark = chosen;
    if (watermark === undefined)
      watermark = (await this.projectSettings(ownerId, projectId))?.watermark ?? null;
    if (watermark?.kind === 'LOGO') {
      const logo = await this.prisma.asset.findFirst({
        where: {
          id: watermark.assetId,
          ownerId,
          deletedAt: null,
          status: 'READY',
          kind: 'IMAGE',
        },
        select: { id: true },
      });
      if (!logo)
        throw unprocessable(
          'WATERMARK_LOGO_INVALID',
          'Choose one of your own ready images as the watermark logo',
        );
    }
    return watermark;
  }

  async render(ownerId: string, versionId: string, dto: RenderVideo, requestId?: string) {
    const v = await this.media.producibleVersion(ownerId, versionId);
    const selections = await this.prisma.mediaSelection.findMany({
      where: { ownerId, scriptVersionId: v.id },
      include: { asset: true },
    });
    const pick = (i: number, role: 'VOICE' | 'VISUAL') =>
      selections.find((s) => s.sceneIndex === i && s.role === role && s.asset.status === 'READY')
        ?.asset;

    if (dto.song && v.mode !== 'KIDS_RHYME')
      throw unprocessable('SONG_NEEDS_KIDS_RHYME', 'Only kids rhyme scripts can be sung');
    // A sung video makes its own voice, so only the pictures are needed.
    const missing = v.scenes.flatMap((s, i) => [
      ...(pick(i, 'VISUAL') ? [] : [{ scene: i + 1, role: 'VISUAL' }]),
      ...(!dto.song && s.narration.trim() && !pick(i, 'VOICE')
        ? [{ scene: i + 1, role: 'VOICE' }]
        : []),
    ]);
    if (missing.length)
      throw unprocessable(
        'MEDIA_INCOMPLETE',
        'Every scene needs a visual and its narration first',
        { missing },
      );

    let sceneModes: ('TEMPLATE' | 'AI_ANIMATION')[];
    if (dto.mode === 'HYBRID') {
      if (dto.sceneModes?.length !== v.scenes.length)
        throw unprocessable(
          'SCENE_MODES_MISMATCH',
          `Choose a mode for each of the ${String(v.scenes.length)} scenes`,
        );
      sceneModes = dto.sceneModes;
    } else
      sceneModes = v.scenes.map(() => (dto.mode === 'AI_ANIMATION' ? 'AI_ANIMATION' : 'TEMPLATE'));
    const needsMotion = sceneModes.some(
      (m, i) => m === 'AI_ANIMATION' && pick(i, 'VISUAL')?.kind === 'IMAGE',
    );
    if (needsMotion && !this.config.MOTION_PROVIDER)
      throw unprocessable(
        'AI_ANIMATION_UNAVAILABLE',
        'No image-to-video provider is configured. Use template motion, or pick video clips for AI scenes.',
      );

    const watermark = await this.watermarkFor(ownerId, v.item.projectId, dto.watermark);
    // The project's brand kit at the time of the render, frozen into the revision.
    const brand = (await this.projectSettings(ownerId, v.item.projectId))?.brand ?? null;

    // Only a render whose job is still live blocks a new one: a cancelled render waiting in the
    // queue, or one whose job died (dead-lettered after stalls), must not block the item forever.
    const assertNotRendering = async (db: Pick<PrismaClient, 'video' | 'generationJob'>) => {
      const open = await db.video.findMany({
        where: { ownerId, contentItemId: v.item.id, status: { in: ['QUEUED', 'RENDERING'] } },
        select: { generationJobId: true },
      });
      if (!open.length) return;
      const jobIds = open.flatMap((o) => (o.generationJobId ? [o.generationJobId] : []));
      const live =
        open.length > jobIds.length ||
        (await db.generationJob.count({
          where: { id: { in: jobIds }, status: { in: ['QUEUED', 'RUNNING'] } },
        })) > 0;
      if (live)
        throw conflict('RENDER_IN_PROGRESS', 'A video for this content is already rendering');
    };
    await assertNotRendering(this.prisma);

    const size = OUTPUT_PRESETS[dto.output];
    const settings = {
      preset: dto.output,
      width: size.width,
      height: size.height,
      fps: dto.fps,
      burnSubtitles: dto.burnSubtitles,
      highlightWords: dto.highlightWords,
      showTitle: dto.showTitle,
      music: dto.music,
      musicVolume: dto.musicVolume,
      soundEffects: dto.soundEffects,
      song: dto.song,
      watermark,
      brand,
      extraOutputs: dto.extraOutputs.map((preset) => ({ preset, ...OUTPUT_PRESETS[preset] })),
    };
    const correlationId = requestId ?? randomUUID();
    const create = () =>
      this.prisma.$transaction(async (tx) => {
        // Checked again inside the transaction: two render requests at once both pass the check
        // above; the revision number is unique, so the second one retries (below) and is refused
        // here once the first has committed, instead of queueing a second render.
        await assertNotRendering(tx);
        const last = await tx.video.findFirst({
          where: { contentItemId: v.item.id },
          orderBy: { revision: 'desc' },
          select: { revision: true },
        });
        const video = await tx.video.create({
          data: {
            ownerId,
            contentItemId: v.item.id,
            scriptVersionId: v.id,
            revision: (last?.revision ?? 0) + 1,
            language: v.language,
            mode: dto.mode,
            settings,
            createdById: ownerId,
            scenes: {
              create: v.scenes.map((s, i) => ({
                index: i,
                mode: sceneModes[i] ?? 'TEMPLATE',
                kind: s.kind,
                transition: s.transition,
                onScreenText: s.onScreenText,
                narration: s.narration,
                motionPrompt: s.motionPrompt,
                plannedSec: s.durationSec,
                visualAssetId: pick(i, 'VISUAL')?.id ?? '',
                voiceAssetId: pick(i, 'VOICE')?.id ?? null,
              })),
            },
          },
        });
        // Any new render withdraws standing approvals of earlier revisions; approval never transfers.
        await tx.approval.updateMany({
          where: { ownerId, contentItemId: v.item.id, decision: 'APPROVED', revokedAt: null },
          data: {
            revokedAt: new Date(),
            revokedReason: 'A newer revision was rendered',
            supersededByRevision: video.revision,
          },
        });
        await tx.contentItem.updateMany({
          where: { id: v.item.id, ownerId, status: { in: ['IN_REVIEW', 'APPROVED'] } },
          data: { status: 'PRODUCING' },
        });
        await cancelPendingPublishes(
          tx,
          { ownerId, contentItemId: v.item.id },
          `Revision ${String(video.revision)} was rendered, so the approval of the earlier revision no longer applies`,
        );
        const job = await tx.generationJob.create({
          data: {
            ownerId,
            type: VIDEO_JOBS.render,
            entityType: VIDEO_ENTITY,
            entityId: video.id,
            correlationId,
          },
        });
        const updated = await tx.video.update({
          where: { id: video.id },
          data: { generationJobId: job.id },
          include: WITH_ASSETS,
        });
        return { video: updated, job };
      });
    let created: Awaited<ReturnType<typeof create>>;
    try {
      created = await create();
    } catch (err) {
      // Two renders requested at once: the revision number is unique, so retry once.
      if ((err as { code?: string }).code !== 'P2002') throw err;
      created = await create();
    }
    const payload: RenderJobPayload = {
      schemaVersion: 1,
      correlationId,
      ownerId,
      entityId: created.video.id,
      generationJobId: created.job.id,
      data: { videoId: created.video.id },
    };
    try {
      await this.queues.enqueue('render', VIDEO_JOBS.render, payload);
    } catch (err) {
      await this.prisma.$transaction([
        this.prisma.generationJob.update({
          where: { id: created.job.id },
          data: { status: 'FAILED', error: 'Could not be queued', finishedAt: new Date() },
        }),
        this.prisma.video.update({
          where: { id: created.video.id },
          data: { status: 'FAILED', error: 'Could not be queued' },
        }),
      ]);
      throw err;
    }
    return { video: await this.view(created.video), job: toJobView(created.job) };
  }

  async list(ownerId: string, itemId: string) {
    assertFound(
      await this.prisma.contentItem.findFirst({ where: { id: itemId, ownerId } }),
      'Content item',
    );
    const videos = await this.prisma.video.findMany({
      where: { ownerId, contentItemId: itemId },
      orderBy: { revision: 'desc' },
      include: WITH_ASSETS,
    });
    const [jobs, approvals] = await Promise.all([
      this.prisma.generationJob.findMany({
        where: { ownerId, entityType: VIDEO_ENTITY, entityId: { in: videos.map((x) => x.id) } },
      }),
      this.prisma.approval.findMany({ where: { ownerId, contentItemId: itemId } }),
    ]);
    return Promise.all(
      videos.map(async (x) => {
        const job = jobs.find((j) => j.id === x.generationJobId);
        return {
          ...(await this.view(x)),
          job: job ? toJobView(job) : null,
          review: this.review(x, videos, approvals),
        };
      }),
    );
  }

  /** SubRip subtitles of a rendered video, timed to the final file (converted from its WebVTT). */
  async srt(ownerId: string, id: string) {
    const v = assertFound(
      await this.prisma.video.findFirst({
        where: { id, ownerId },
        include: { subtitleAsset: true, contentItem: { select: { title: true } } },
      }),
      'Video',
    );
    if (v.status !== 'READY' || v.subtitleAsset?.status !== 'READY')
      throw conflict('SUBTITLES_NOT_READY', 'Subtitles are available once the video is ready');
    const vtt = new TextDecoder().decode(await this.storage.getBytes(v.subtitleAsset.storageKey));
    return {
      body: vttToSrt(vtt),
      filename: `${fileStem(v.contentItem.title)}-r${String(v.revision)}.srt`,
    };
  }

  async get(ownerId: string, id: string) {
    const v = assertFound(
      await this.prisma.video.findFirst({
        where: { id, ownerId },
        include: {
          ...WITH_ASSETS,
          scenes: { orderBy: { index: 'asc' }, include: { visualAsset: true } },
          contentItem: { select: { title: true } },
        },
      }),
      'Video',
    );
    // Downloads are named after the video ("why-cats-purr-r2.mp4"), not a storage key (P23-10).
    const stem = `${fileStem(v.contentItem.title)}-r${String(v.revision)}`;
    const [job, siblings, approvals] = await Promise.all([
      v.generationJobId
        ? this.prisma.generationJob.findFirst({ where: { id: v.generationJobId, ownerId } })
        : null,
      this.prisma.video.findMany({
        where: { ownerId, contentItemId: v.contentItemId },
        select: { revision: true, status: true },
      }),
      this.prisma.approval.findMany({ where: { ownerId, videoId: v.id } }),
    ]);
    return {
      ...(await this.view(v, stem)),
      review: this.review(v, siblings, approvals),
      downloadUrl: await this.sign(v.outputAsset, `${stem}.mp4`),
      thumbnailDownloadUrl: await this.sign(v.thumbnailAsset, `${stem}-thumbnail.jpg`),
      job: job ? toJobView(job) : null,
      scenes: await Promise.all(
        v.scenes.map(async (s: VideoScene & { visualAsset: Asset }) => ({
          index: s.index,
          kind: s.kind,
          mode: s.mode,
          transition: s.transition,
          onScreenText: s.onScreenText,
          narration: s.narration,
          plannedSec: s.plannedSec,
          startSec: s.startSec,
          durationSec: s.durationSec,
          visualAssetId: s.visualAssetId,
          voiceAssetId: s.voiceAssetId,
          clipAssetId: s.clipAssetId,
          thumbnailUrl: s.visualAsset.kind === 'IMAGE' ? await this.sign(s.visualAsset) : null,
        })),
      ),
    };
  }
}
