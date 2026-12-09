import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseScriptContent } from '@uvs/ai-core';
import { type Asset, type Prisma, type PrismaClient, recordUsage } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { InvalidPayloadError, type JobHandler, UnrecoverableError } from '@uvs/queue';
import { buildObjectKey, sha256 } from '@uvs/storage';
import { renderJobPayloadSchema } from '@uvs/validation';
import {
  type Alignment,
  buildAss,
  buildCues,
  composeVideo,
  decodeCheck,
  extractPoster,
  FfmpegError,
  generationKey,
  type MediaAdapters,
  MediaProviderError,
  motionFor,
  planTimeline,
  probe,
  renderSceneClip,
  sfxDuration,
  synthMusic,
  synthSfx,
  toVtt,
  type Transition,
  validateOutput,
} from '@uvs/video-core';
import type { MediaStorage } from './media.js';

export interface RenderDeps {
  prisma: PrismaClient;
  storage: MediaStorage;
  adapters: MediaAdapters;
  logger: Logger;
  tempDir: string;
}

interface RenderSettings {
  width: number;
  height: number;
  fps: number;
  burnSubtitles: boolean;
  showTitle: boolean;
  /** Missing on videos rendered before Phase 15: those had no music or effects. */
  music?: boolean;
  musicVolume?: number;
  soundEffects?: boolean;
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[…]|\.\.\./g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** On-screen text that is just the start of (or all of) what is being said. */
export function echoesNarration(onScreen: string, narration: string): boolean {
  const a = plain(onScreen);
  return !!a && plain(narration).startsWith(a);
}

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
};
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/**
 * video.render: compose a frozen render request into an MP4 (P09-WK-01..07).
 * Scene clips are cached in the job's folder so a retry resumes where it stopped; the folder is
 * removed when the job succeeds or finally fails.
 */
export function createRenderHandler({
  prisma,
  storage,
  adapters,
  logger,
  tempDir,
}: RenderDeps): JobHandler {
  return async (job, _token, signal) => {
    const parsed = renderJobPayloadSchema.safeParse(job.data);
    if (!parsed.success || !parsed.data.generationJobId)
      throw new InvalidPayloadError('Invalid video.render payload');
    const { ownerId, generationJobId, data } = parsed.data;

    const gj = await prisma.generationJob.findFirst({ where: { id: generationJobId, ownerId } });
    if (!gj || gj.status === 'CANCELLED' || gj.status === 'SUCCEEDED')
      return { skipped: gj?.status ?? 'missing' };
    const video = await prisma.video.findFirst({
      where: { id: data.videoId, ownerId },
      include: {
        scenes: { orderBy: { index: 'asc' }, include: { visualAsset: true, voiceAsset: true } },
        scriptVersion: true,
      },
    });
    const dir = join(tempDir, 'videos', data.videoId);
    const cleanup = () => rm(dir, { recursive: true, force: true });
    /** After a render: in review when there is a playable revision to review, else back to draft. */
    const releaseItem = async () => {
      const itemId = video?.contentItemId ?? '';
      const reviewable = await prisma.video.count({
        where: { ownerId, contentItemId: itemId, status: 'READY' },
      });
      await prisma.contentItem.updateMany({
        where: { id: itemId, ownerId, status: 'PRODUCING' },
        data: { status: reviewable ? 'IN_REVIEW' : 'DRAFT' },
      });
    };
    const fail = async (error: string, validation?: Prisma.InputJsonValue): Promise<never> => {
      await prisma.$transaction([
        prisma.generationJob.update({
          where: { id: gj.id },
          data: { status: 'FAILED', error, finishedAt: new Date() },
        }),
        prisma.video.updateMany({
          where: { id: data.videoId, ownerId },
          data: {
            status: 'FAILED',
            error,
            ...(validation ? { validation } : {}),
          },
        }),
      ]);
      await releaseItem();
      await cleanup();
      throw new UnrecoverableError(error);
    };
    if (!video) return fail('The video no longer exists');
    if (video.status === 'READY') return { skipped: 'READY' };
    const content = parseScriptContent(video.scriptVersion.content);
    if (!content.success) return fail('The script version could not be read');
    const settings = video.settings as unknown as RenderSettings;
    const output = { width: settings.width, height: settings.height, fps: settings.fps };

    await prisma.$transaction([
      prisma.generationJob.update({
        where: { id: gj.id },
        data: {
          status: 'RUNNING',
          progress: 2,
          attempts: { increment: 1 },
          startedAt: gj.startedAt ?? new Date(),
          provider: 'ffmpeg',
          model: adapters.motion ? `motion:${adapters.motion.provider}` : null,
        },
      }),
      prisma.video.update({ where: { id: video.id }, data: { status: 'RENDERING', error: null } }),
      prisma.contentItem.updateMany({
        where: {
          id: video.contentItemId,
          ownerId,
          status: { in: ['DRAFT', 'PRODUCING', 'IN_REVIEW', 'APPROVED'] },
        },
        data: { status: 'PRODUCING' },
      }),
    ]);
    const progress = (p: number) =>
      prisma.generationJob.update({
        where: { id: gj.id },
        data: { progress: Math.min(97, Math.round(p)) },
      });

    const store = async (
      bytes: Uint8Array,
      mimeType: string,
      kind: 'VIDEO' | 'IMAGE' | 'SUBTITLE',
      fields: Pick<Prisma.AssetUncheckedCreateInput, 'title' | 'tags' | 'license'> &
        Partial<Prisma.AssetUncheckedCreateInput>,
    ): Promise<Asset> => {
      const storageKey = buildObjectKey({
        ownerId,
        projectId: fields.projectId ?? undefined,
        kind: kind === 'VIDEO' ? 'video' : kind.toLowerCase(),
        extension: EXT[mimeType] ?? (kind === 'SUBTITLE' ? 'vtt' : 'jpg'),
      });
      const { checksum } = await storage.put(storageKey, bytes, mimeType);
      return prisma.asset.create({
        data: {
          ...fields,
          ownerId,
          contentItemId: video.contentItemId,
          kind,
          origin: 'GENERATED',
          status: 'READY',
          storageKey,
          mimeType,
          sizeBytes: bytes.byteLength,
          checksum,
          generationJobId: gj.id,
        },
      });
    };
    const projectId = video.scenes[0]?.visualAsset.projectId ?? null;
    const renderStarted = Date.now();
    const used = (
      kind: 'MOTION' | 'RENDER',
      provider: string,
      model: string | null,
      quantity: number,
    ) =>
      recordUsage(
        prisma,
        {
          ownerId,
          kind,
          provider,
          model,
          quantity: Math.round(quantity * 100) / 100,
          unit: 'seconds',
          projectId,
          contentItemId: video.contentItemId,
          generationJobId: gj.id,
        },
        (err) => {
          logger.warn({ err: (err as Error).message }, 'usage not recorded');
        },
      );

    try {
      await mkdir(dir, { recursive: true });
      const n = video.scenes.length;
      const timeline = planTimeline(
        video.scenes.map((s) => ({
          durationSec: s.plannedSec,
          voiceDurationSec: s.voiceAsset?.durationSec ?? null,
          transition: s.transition as Transition,
        })),
        output.fps,
      );

      // 1. Scene clips (cached for resume).
      for (const [i, scene] of video.scenes.entries()) {
        if (signal?.aborted) throw new Error('Job cancelled');
        const t = timeline.scenes[i];
        if (!t) continue;
        const clipFile = join(dir, `scene_${String(i)}.mp4`);
        if (await exists(`${clipFile}.done`)) continue;

        let input: { kind: 'image' | 'video'; path: string };
        const visual = scene.visualAsset;
        if (visual.kind === 'VIDEO') {
          input = { kind: 'video', path: join(dir, `visual_${String(i)}.mp4`) };
          await writeFile(input.path, await storage.getBytes(visual.storageKey));
        } else if (scene.mode === 'AI_ANIMATION') {
          // AI animation: animate the still once; the clip is kept and reused by its generation key.
          const motion = adapters.motion;
          if (!motion) return await fail('AI animation is not configured; use template motion');
          const key = generationKey({
            kind: 'motion',
            provider: motion.provider,
            model: motion.model,
            image: visual.checksum ?? visual.id,
            prompt: scene.motionPrompt,
            durationSec: Math.ceil(t.duration),
          });
          let clip = await prisma.asset.findFirst({
            where: { ownerId, generationKey: key, status: 'READY', deletedAt: null },
          });
          if (!clip) {
            const r = await motion.animate(
              {
                image: await storage.getBytes(visual.storageKey),
                mimeType: visual.mimeType,
                prompt: scene.motionPrompt,
                durationSec: t.duration,
              },
              signal,
            );
            await used('MOTION', motion.provider, motion.model, r.durationSec);
            clip = await store(r.video, r.mimeType, 'VIDEO', {
              title: `Animated · ${visual.title}`,
              tags: ['animation'],
              durationSec: r.durationSec,
              projectId,
              provider: motion.provider,
              model: motion.model,
              prompt: scene.motionPrompt,
              license:
                motion.provider === 'mock'
                  ? 'Placeholder generated locally; replace before publishing'
                  : `Generated with ${motion.provider} (${motion.model}); use is subject to the provider's terms`,
              generationKey: key,
              metadata: { sourceAssetId: visual.id, videoId: video.id, sceneIndex: i },
            });
          }
          await prisma.videoScene.update({
            where: { id: scene.id },
            data: { clipAssetId: clip.id },
          });
          input = { kind: 'video', path: join(dir, `clip_${String(i)}.mp4`) };
          await writeFile(input.path, await storage.getBytes(clip.storageKey));
        } else {
          input = {
            kind: 'image',
            path: join(dir, `visual_${String(i)}.${EXT[visual.mimeType] ?? 'png'}`),
          };
          await writeFile(input.path, await storage.getBytes(visual.storageKey));
        }
        await renderSceneClip(
          input,
          t.duration,
          motionFor(scene.motionPrompt),
          clipFile,
          output,
          { signal },
          content.data.scenes[scene.index]?.shade ?? null,
        );
        await writeFile(`${clipFile}.done`, '');
        await progress(5 + ((i + 1) / n) * 65);
      }

      // 2. Narration, captions and text overlays, timed to the final timeline.
      const narration: { file: string; start: number }[] = [];
      const segments = [];
      for (const [i, scene] of video.scenes.entries()) {
        const t = timeline.scenes[i];
        const voice = scene.voiceAsset;
        if (!t || !voice) continue;
        const file = `voice_${String(i)}.${EXT[voice.mimeType] ?? 'wav'}`;
        if (!(await exists(join(dir, file))))
          await writeFile(join(dir, file), await storage.getBytes(voice.storageKey));
        narration.push({ file, start: t.narrationStart });
        const meta = voice.metadata as { alignment?: Alignment | null };
        segments.push({
          start: t.narrationStart,
          duration: voice.durationSec ?? t.duration,
          text: scene.narration,
          alignment: meta.alignment ?? null,
        });
      }
      const cues = buildCues(segments);
      const first = timeline.scenes[0];
      const { ass, margins } = buildAss({
        width: output.width,
        height: output.height,
        title:
          settings.showTitle && first
            ? { text: content.data.title, start: 0, end: Math.min(2.5, first.duration) }
            : null,
        overlays: video.scenes.map((s, i) => {
          const t = timeline.scenes[i];
          const next = timeline.scenes[i + 1];
          return {
            // With subtitles burned in, a line that only repeats the narration is left out.
            text:
              settings.burnSubtitles && echoesNarration(s.onScreenText, s.narration)
                ? ''
                : s.onScreenText,
            start: t ? t.narrationStart : 0,
            end: t ? t.start + t.duration - (next?.transitionIn.duration ?? 0) : 0,
          };
        }),
        captions: settings.burnSubtitles ? cues : [],
      });
      await writeFile(join(dir, 'text.ass'), ass);

      // Original music and sound effects, made here from the script's choices.
      const mood = content.data.music.mood;
      let music: { file: string; volume: number } | null = null;
      if (settings.music !== false && mood !== 'NONE') {
        await synthMusic(mood, content.data.music.bpm, timeline.total, join(dir, 'music.wav'), {
          signal,
        });
        music = { file: 'music.wav', volume: settings.musicVolume ?? 0.35 };
      }
      const sfx: { file: string; start: number }[] = [];
      if (settings.soundEffects !== false) {
        for (const [i, t] of timeline.scenes.entries()) {
          const kind = content.data.scenes[video.scenes[i]?.index ?? i]?.sfx;
          if (!kind) continue;
          const file = `sfx_${kind}.wav`;
          if (!(await exists(join(dir, file)))) await synthSfx(kind, join(dir, file), { signal });
          // Land the effect where the scene (or its transition) begins, inside the video.
          sfx.push({
            file,
            start: Math.max(0, Math.min(t.start, timeline.total - sfxDuration(kind))),
          });
        }
      }
      await progress(75);

      // 3. Compose, encode and check.
      await composeVideo(
        {
          clips: video.scenes.map((_, i) => `scene_${String(i)}.mp4`),
          timeline,
          narration,
          ass: 'text.ass',
          music,
          sfx,
          out: 'final.mp4',
          output,
          cwd: dir,
        },
        { signal },
      );
      await progress(88);
      const finalPath = join(dir, 'final.mp4');
      const result = validateOutput(
        await probe(finalPath),
        { ...output, durationSec: timeline.total, cues, margins },
        await decodeCheck(finalPath),
      );
      if (!result.passed)
        return await fail(
          `The render failed technical checks: ${result.checks
            .filter((c) => !c.passed)
            .map((c) => c.name)
            .join(', ')}`,
          result as unknown as Prisma.InputJsonValue,
        );
      await extractPoster(finalPath, Math.min(1, timeline.total / 2), join(dir, 'poster.jpg'));

      // 4. Store outputs and finish.
      const mp4 = new Uint8Array(await readFile(finalPath));
      const checksum = sha256(mp4);
      const label = `${content.data.title} · revision ${String(video.revision)}`;
      const out = await store(mp4, 'video/mp4', 'VIDEO', {
        title: label,
        tags: ['render', video.language],
        projectId,
        durationSec: timeline.total,
        width: output.width,
        height: output.height,
        language: video.language,
        provider: 'uvs',
        model: 'ffmpeg-composer-1',
        license: 'Rendered from this project’s assets; check each source asset’s licence',
        metadata: { videoId: video.id, revision: video.revision },
      });
      const poster = await store(
        new Uint8Array(await readFile(join(dir, 'poster.jpg'))),
        'image/jpeg',
        'IMAGE',
        {
          title: `Poster · ${label}`,
          tags: ['poster'],
          projectId,
          width: output.width,
          height: output.height,
          provider: 'uvs',
          model: 'ffmpeg-composer-1',
          license: 'Frame from the rendered video',
          metadata: { videoId: video.id },
        },
      );
      const subs = await store(new TextEncoder().encode(toVtt(cues)), 'text/vtt', 'SUBTITLE', {
        title: `Subtitles · ${label}`,
        tags: ['subtitles', video.language],
        projectId,
        durationSec: timeline.total,
        language: video.language,
        provider: 'uvs',
        model: 'subtitles-1',
        license: 'Derived from the script',
        metadata: { videoId: video.id, cues: cues.length },
      });
      await prisma.$transaction([
        ...timeline.scenes.map((t, i) =>
          prisma.videoScene.updateMany({
            where: { videoId: video.id, index: i },
            data: { startSec: t.start, durationSec: t.duration },
          }),
        ),
        prisma.video.update({
          where: { id: video.id },
          data: {
            status: 'READY',
            outputAssetId: out.id,
            posterAssetId: poster.id,
            subtitleAssetId: subs.id,
            checksum,
            durationSec: timeline.total,
            sizeBytes: mp4.byteLength,
            validation: result as unknown as Prisma.InputJsonValue,
            completedAt: new Date(),
          },
        }),
        prisma.generationJob.update({
          where: { id: gj.id },
          data: { status: 'SUCCEEDED', progress: 100, error: null, finishedAt: new Date() },
        }),
      ]);
      // Render time is our own compute: tracked for capacity, costed at 0.
      await used('RENDER', 'ffmpeg', video.mode, (Date.now() - renderStarted) / 1000);
      await releaseItem();
      await cleanup();
      logger.info(
        { videoId: video.id, revision: video.revision, durationSec: timeline.total },
        'video rendered',
      );
      return { videoId: video.id, checksum };
    } catch (err) {
      if (err instanceof UnrecoverableError) throw err;
      if (err instanceof MediaProviderError && !err.retryable) return fail(err.message);
      const message =
        err instanceof MediaProviderError
          ? err.message
          : err instanceof FfmpegError
            ? 'The renderer failed'
            : 'Rendering failed';
      const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      logger.warn(
        {
          err:
            err instanceof FfmpegError
              ? { message: err.message, stderr: err.stderr.slice(-1500) }
              : err,
          videoId: data.videoId,
          last,
        },
        'render attempt failed',
      );
      if (last) return fail(message);
      // Keep the folder: the retry resumes from the scenes already rendered.
      await prisma.generationJob.update({ where: { id: gj.id }, data: { error: message } });
      throw new Error(message, { cause: err });
    }
  };
}
