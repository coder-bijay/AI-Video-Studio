import { checkSceneTiming } from '@avs/shared-types';
import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Patch } from '@nestjs/common';
import type { z } from 'zod';
import { DecisionSchema as Decision, RenderOptionsSchema, SceneEditSchema as SceneEdit } from '@avs/validation';
import { DEFAULT_OUTPUT, type MusicSetting, type StructuredScript } from '@avs/shared-types';
import { CurrentUser, Db, JobsService, requireStorage, Storage, ZodPipe, type AuthUser } from '../common/common';
import { ownedScriptVersion, ownedVideo } from '../common/ownership';
import { placeMedia } from '@avs/video-core';
import { clearRenderOutput, sameRevisionBlocked } from './revision-target';
import { assertOwnLogo } from './watermark';
import { videoFileName } from './file-name';

@Controller()
export class VideosController {
  constructor(
    private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly storage: Storage,
  ) {}

  @Post('script-versions/:id/generate-video')
  @HttpCode(202)
  async generate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(RenderOptionsSchema)) opts: z.infer<typeof RenderOptionsSchema>) {
    requireStorage();
    const v = await ownedScriptVersion(this.db.client, u.id, id);
    const script = v.content as unknown as StructuredScript;
    const { useItemMedia, target, music: musicChoice, ...rest } = opts;
    await assertOwnLogo(this.db.client, u.id, rest.watermark);
    // Music: a mood for a track the app makes, or the owner's own audio (checked now; never another owner's).
    let music: MusicSetting | null = null;
    if (musicChoice && 'mood' in musicChoice) music = { source: 'generated', mood: musicChoice.mood };
    else if (musicChoice && 'assetId' in musicChoice) {
      const own = await this.db.client.asset.count({ where: { id: musicChoice.assetId, ownerId: u.id, confirmed: true, type: 'AUDIO' } });
      if (!own) throw new BadRequestException('The music track must be one of your own audio files.');
      music = { source: 'upload', assetId: musicChoice.assetId, mood: 'calm' };
    }
    // Extra frames: this render's choice, else the video idea's.
    const extraFormats =
      rest.extraFormats ??
      (await this.db.client.contentItem.findUnique({ where: { id: v.script.contentItemId }, select: { extraFormats: true } }))?.extraFormats ??
      [];
    const output = { ...rest, music, extraFormats };
    // The idea's own photos/clips, re-checked now (deleted or another owner's ids simply drop out).
    const item = useItemMedia ? await this.db.client.contentItem.findUnique({ where: { id: v.script.contentItemId }, select: { mediaAssetIds: true } }) : null;
    const usable = item?.mediaAssetIds.length
      ? await this.db.client.asset.findMany({
          where: { id: { in: item.mediaAssetIds }, ownerId: u.id, confirmed: true, type: { in: ['IMAGE', 'VIDEO'] } },
          select: { id: true },
        })
      : [];
    const usableIds = new Set(usable.map((a) => a.id));
    const scenes = placeMedia(
      script.scenes.map((s) => ({ ...s, assetId: null as string | null })),
      (item?.mediaAssetIds ?? []).filter((x) => usableIds.has(x)),
    );
    const last = await this.db.client.video.findFirst({
      where: { scriptVersionId: id },
      orderBy: { revision: 'desc' },
      include: { approvals: { select: { revision: true, decision: true } }, _count: { select: { publishJobs: true } } },
    });
    // Stored on the revision: re-renders from scene edits keep the same look.
    const outputSettings = { ...DEFAULT_OUTPUT, targetDurationSec: script.scenes.reduce((s, x) => s + x.durationSec, 0), ...output };
    const sceneRows = scenes.map((s) => ({
      order: s.order,
      durationSec: s.durationSec,
      narration: s.narration,
      onScreenText: s.onScreenText,
      visualPrompt: s.visualPrompt,
      motionPrompt: s.motionPrompt,
      transition: s.transition,
      mode: s.mode,
      claimIds: s.claimIds,
      assetId: s.assetId,
    }));
    if (target === 'same' && last) {
      const blocked = sameRevisionBlocked({ ...last, publishJobs: last._count.publishJobs });
      if (blocked) throw new ConflictException(blocked);
      await clearRenderOutput(this.db.client, this.storage.client, u.id, last.id);
      await this.db.client.$transaction([
        this.db.client.videoScene.deleteMany({ where: { videoId: last.id } }),
        this.db.client.video.update({ where: { id: last.id }, data: { outputSettings, scenes: { create: sceneRows } } }),
      ]);
      await this.db.client.contentItem.update({ where: { id: v.script.contentItemId }, data: { status: 'PRODUCING' } });
      const job = await this.jobs.start(u.id, 'RENDER', 'render', { type: 'Video', id: last.id }, { videoId: last.id });
      return { videoId: last.id, revision: last.revision, sameRevision: true, ...job };
    }
    const video = await this.db.client.video.create({
      data: {
        scriptVersionId: id,
        revision: (last?.revision ?? 0) + 1,
        outputSettings,
        scenes: { create: sceneRows },
      },
    });
    await this.db.client.contentItem.update({ where: { id: v.script.contentItemId }, data: { status: 'PRODUCING' } });
    const job = await this.jobs.start(u.id, 'RENDER', 'render', { type: 'Video', id: video.id }, { videoId: video.id });
    return { videoId: video.id, revision: video.revision, ...job };
  }

  @Get('script-versions/:id/videos')
  async listForScript(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedScriptVersion(this.db.client, u.id, id);
    return this.db.client.video.findMany({
      where: { scriptVersionId: id },
      orderBy: { revision: 'desc' },
      // Post count: the editor only offers "update this revision" while it was never posted.
      include: { approvals: true, _count: { select: { publishJobs: true } } },
    });
  }

  @Get('videos/:id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return ownedVideo(this.db.client, u.id, id);
  }

  @Get('videos/:id/download')
  async download(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const v = await ownedVideo(this.db.client, u.id, id);
    if (v.mediaPurgedAt) throw new ConflictException("This unapproved revision's media was removed by the retention policy. Request a new render.");
    if (!v.storageKey) throw new ConflictException('Video has not finished rendering');
    // url plays in the page; downloadUrl saves the file under the video's own name.
    const filename = videoFileName((v.scriptVersion.content as { title?: string } | null)?.title, v);
    return {
      url: await this.storage.client.downloadUrl(v.storageKey),
      downloadUrl: await this.storage.client.downloadUrl(v.storageKey, 900, { filename }),
      filename,
    };
  }

  /** One extra frame of this revision (square, landscape), as a link to play or save. */
  @Get('videos/:id/formats/:preset/download')
  async downloadFormat(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('preset') preset: string) {
    const v = await ownedVideo(this.db.client, u.id, id);
    if (v.mediaPurgedAt) throw new ConflictException("This unapproved revision's media was removed by the retention policy. Request a new render.");
    const f = v.formats.find((x) => x.preset === preset);
    if (!f) throw new NotFoundException('This revision has no file in that format');
    const filename = videoFileName((v.scriptVersion.content as { title?: string } | null)?.title, v).replace(/\.mp4$/, `-${preset}.mp4`);
    return {
      url: await this.storage.client.downloadUrl(f.storageKey),
      downloadUrl: await this.storage.client.downloadUrl(f.storageKey, 900, { filename }),
      filename,
    };
  }

  /**
   * The captions rendered with this revision (WebVTT), for the preview player's <track>.
   * Returned as text so the browser can use it without cross-origin storage access.
   */
  @Get('videos/:id/captions')
  async captions(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const v = await ownedVideo(this.db.client, u.id, id);
    if (v.mediaPurgedAt || !v.storageKey) throw new NotFoundException('No captions for this revision');
    const sub = await this.db.client.asset.findFirst({
      where: {
        ownerId: u.id,
        type: 'SUBTITLE',
        confirmed: true,
        AND: [{ generation: { path: ['videoId'], equals: v.id } }, { generation: { path: ['revision'], equals: v.revision } }],
      },
      orderBy: { createdAt: 'desc' },
      select: { storageKey: true, tags: true },
    });
    if (!sub) throw new NotFoundException('No captions for this revision');
    const vtt = (await this.storage.client.getBuffer(sub.storageKey)).toString('utf8');
    if (!vtt.startsWith('WEBVTT')) throw new NotFoundException('No captions for this revision');
    return { language: sub.tags[0] ?? 'en', vtt };
  }

  /**
   * Scene edits never mutate a rendered revision: they create revision N+1,
   * which needs its own render and its own approval.
   * Changing narration of a scene linked to claims is refused — factual meaning
   * must change through the script, where claim checks run.
   */
  @Patch('videos/:id/scenes')
  @HttpCode(202)
  async editScenes(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(SceneEdit)) b: z.infer<typeof SceneEdit>) {
    const v = await ownedVideo(this.db.client, u.id, id);
    const edits = new Map(b.scenes.map((s) => [s.order, s]));
    for (const [order, e] of edits) {
      const scene = v.scenes.find((s) => s.order === order);
      if (!scene) throw new BadRequestException(`Scene ${order} does not exist`);
      if (e.narration !== undefined && e.narration !== scene.narration && scene.claimIds.length > 0) {
        throw new ConflictException(`Scene ${order} narrates verified claims; edit it through the script instead`);
      }
    }
    // Timing: the scenes must still add up to the video's length, and edited narration must fit.
    const merged = v.scenes.map((s) => ({ ...s, ...Object.fromEntries(Object.entries(edits.get(s.order) ?? {}).filter(([, val]) => val !== undefined)) }));
    const target = Number((v.outputSettings as { targetDurationSec?: unknown } | null)?.targetDurationSec) || v.scenes.reduce((n, s) => n + s.durationSec, 0);
    const touched = new Set([...edits].filter(([, e]) => e.narration !== undefined || e.durationSec !== undefined).map(([o]) => o));
    const errors = checkSceneTiming(merged, target, { checkNarration: touched }).filter((i) => i.level === 'error');
    if (errors.length) throw new BadRequestException({ message: errors.map((i) => i.message).join(' '), issues: errors });
    await this.assertSceneAssets(
      u.id,
      b.scenes.map((s) => s.assetId),
    );
    const merge = (s: (typeof v.scenes)[number]) => {
      const e = edits.get(s.order) ?? {};
      return Object.fromEntries(Object.entries(e).filter(([, val]) => val !== undefined));
    };
    if (b.target === 'same') {
      const blocked = sameRevisionBlocked({ ...v, publishJobs: await this.db.client.publishJob.count({ where: { videoId: v.id } }) });
      if (blocked) throw new ConflictException(blocked);
      await clearRenderOutput(this.db.client, this.storage.client, u.id, v.id);
      await this.db.client.$transaction(
        v.scenes.filter((s) => edits.has(s.order)).map((s) => this.db.client.videoScene.update({ where: { id: s.id }, data: merge(s) })),
      );
      const job = await this.jobs.start(u.id, 'RENDER', 'render', { type: 'Video', id: v.id }, { videoId: v.id });
      return { videoId: v.id, revision: v.revision, sameRevision: true, ...job };
    }
    const last = await this.db.client.video.findFirst({ where: { scriptVersionId: v.scriptVersionId }, orderBy: { revision: 'desc' } });
    const next = await this.db.client.video.create({
      data: {
        scriptVersionId: v.scriptVersionId,
        revision: (last?.revision ?? v.revision) + 1,
        outputSettings: v.outputSettings as object,
        scenes: {
          create: v.scenes.map(({ id: _id, videoId: _v, ...s }) => ({ ...s, ...merge({ ...s, id: _id, videoId: _v }) })),
        },
      },
    });
    const job = await this.jobs.start(u.id, 'RENDER', 'render', { type: 'Video', id: next.id }, { videoId: next.id });
    return { videoId: next.id, revision: next.revision, ...job };
  }

  @Post('videos/:id/revisions/:revision/approve')
  approve(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('revision', ParseIntPipe) revision: number,
    @Body(new ZodPipe(Decision)) b: z.infer<typeof Decision>,
  ) {
    return this.decide(u, id, revision, 'APPROVED', b.notes);
  }

  @Post('videos/:id/revisions/:revision/reject')
  reject(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('revision', ParseIntPipe) revision: number,
    @Body(new ZodPipe(Decision)) b: z.infer<typeof Decision>,
  ) {
    return this.decide(u, id, revision, 'REJECTED', b.notes);
  }

  private async decide(u: AuthUser, id: string, revision: number, decision: 'APPROVED' | 'REJECTED', notes?: string) {
    const v = await ownedVideo(this.db.client, u.id, id);
    if (v.revision !== revision) throw new ConflictException('Revision mismatch — reload and review the current revision');
    if (v.renderStatus !== 'READY' || !v.checksum) throw new ConflictException('Only a rendered, validated revision can be reviewed');
    if (v.mediaPurgedAt || !v.storageKey)
      throw new ConflictException("This revision's media was removed by the retention policy. Request a new render to review it.");
    // Every extra frame asked for must have rendered and passed its checks: one approval covers them all.
    const wanted = (v.outputSettings as { extraFormats?: string[] } | null)?.extraFormats ?? [];
    const missing = wanted.filter((p) => !v.formats.some((f) => f.preset === p));
    if (decision === 'APPROVED' && missing.length)
      throw new ConflictException(`This revision is missing its ${missing.join(', ')} file. Render it again before approving.`);
    const formatChecksums = Object.fromEntries(v.formats.map((f) => [f.preset, f.checksum]));
    const approval = await this.db.client.approval.create({
      data: { videoId: id, revision, checksum: v.checksum, decision, notes, reviewerId: u.id, ...(v.formats.length ? { formatChecksums } : {}) },
    });
    if (decision === 'APPROVED') {
      const sv = await this.db.client.scriptVersion.findUniqueOrThrow({ where: { id: v.scriptVersionId }, include: { script: true } });
      await this.db.client.contentItem.update({ where: { id: sv.script.contentItemId }, data: { status: 'APPROVED' } });
    }
    return approval;
  }

  /**
   * A scene visual must be the owner's own confirmed image or video. Another owner's id, an
   * unconfirmed (or not yet scanned) upload, or audio/subtitles all behave like a missing asset.
   */
  private async assertSceneAssets(ownerId: string, ids: (string | null | undefined)[]) {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    if (!wanted.length) return;
    const found = await this.db.client.asset.findMany({
      where: { id: { in: wanted }, ownerId, confirmed: true, type: { in: ['IMAGE', 'VIDEO'] } },
      select: { id: true },
    });
    const ok = new Set(found.map((a) => a.id));
    const missing = wanted.find((id) => !ok.has(id));
    if (missing) throw new NotFoundException('Scene image or video not found');
  }
}
