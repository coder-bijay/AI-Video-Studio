import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseScriptContent } from '@uvs/ai-core';
import { type Asset, type Prisma, type PrismaClient, recordUsage } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import {
  InvalidPayloadError,
  type JobHandler,
  markTemporary,
  UnrecoverableError,
} from '@uvs/queue';
import { buildObjectKey, sha256 } from '@uvs/storage';
import { brandKitSchema, renderJobPayloadSchema } from '@uvs/validation';
import {
  type Alignment,
  buildAss,
  buildCues,
  composeVideo,
  decodeCheck,
  extractPoster,
  renderThumbnail,
  thumbnailSize,
  FfmpegError,
  generationKey,
  buildSongAss,
  makeSongAudio,
  type MediaAdapters,
  sectionTimeline,
  type SongPlan,
  type SongVideoSection,
  MediaProviderError,
  motionFor,
  measureClip,
  planClipStarts,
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

/** Longest time spent looking for a clip's best part. */
const MEASURE_TIMEOUT_MS = 120_000;

export interface RenderDeps {
  prisma: PrismaClient;
  storage: MediaStorage;
  adapters: MediaAdapters;
  logger: Logger;
  tempDir: string;
  /** A natural Nepali voice for songs (Piper .onnx model); espeak-ng is used without it. */
  nepaliVoice?: { model: string; speaker: number } | null;
  /** Recorded GM instruments (.sf2) for song backings; null keeps the code-made ones. */
  songSoundfont?: string | null;
}

interface RenderSettings {
  /** Missing on videos rendered before the presets were recorded. */
  preset?: string;
  width: number;
  height: number;
  fps: number;
  burnSubtitles: boolean;
  /** Karaoke captions; missing on older videos. */
  highlightWords?: boolean;
  showTitle: boolean;
  /** Missing on videos rendered before Phase 15: those had no music or effects. */
  music?: boolean;
  musicVolume?: number;
  soundEffects?: boolean;
  /** More formats of the same revision (Phase 22); missing on older videos. */
  extraOutputs?: { preset: string; width: number; height: number }[];
  /** A text or logo mark in a bottom corner; missing on older videos. */
  watermark?:
    | { kind: 'TEXT'; text: string; position: WatermarkCorner }
    | { kind: 'LOGO'; assetId: string; position: WatermarkCorner }
    | null;
  /** Read through `renderBrandSchema`. */
  brand?: unknown;
  /** Kids rhymes: sing the narration on a beat with karaoke lyrics (Phase 25); missing before. */
  song?: boolean;
}
type WatermarkCorner = 'BOTTOM_LEFT' | 'BOTTOM_RIGHT';

/** The project's brand kit when the revision was queued; missing on older videos. */
const renderBrandSchema = brandKitSchema.nullable().optional();

/** One output file of the revision: the main file, or an extra format in its own folder. */
interface Target {
  preset: string;
  output: { width: number; height: number; fps: number };
  dir: string;
  /** How files in the revision's folder (voice, music, effects) are reached from `dir`. */
  up: string;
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

/** Lyric lines from a scene's narration: its own line breaks, else one line per sentence. */
export function lyricLines(narration: string): string[] {
  const byBreak = narration
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (byBreak.length > 1) return byBreak;
  return (narration.match(/[^.!?।]+[.!?।]*/g) ?? [])
    .map((l) => l.trim())
    .filter((l) => /[\p{L}\p{N}]/u.test(l));
}

/** One song section per scene, in order; a scene with nothing to sing is a short instrumental. */
export function songSections(
  scenes: { narration: string; onScreenText: string }[],
): Pick<SongVideoSection, 'id' | 'title' | 'kind' | 'lines' | 'leadInBars' | 'heading'>[] {
  return scenes.map((s, i) => {
    const lines = lyricLines(s.narration);
    return {
      id: `scene-${String(i + 1)}`,
      title: s.onScreenText.trim().slice(0, 60) || `Part ${String(i + 1)}`,
      heading: null,
      kind: 'SUNG' as const,
      lines,
      // An intro before the first line, and a breath of music for scenes with no words.
      leadInBars: lines.length ? (i === 0 ? 2 : 0.5) : 2,
    };
  });
}

/**
 * video.render: compose a frozen render request into an MP4 (P09-WK-01..07).
 * Scene clips are cached in the job's folder so a retry resumes where it stopped; the folder is
 * removed when the job succeeds or finally fails.
 */
/**
 * Ends a render that will never run (cancelled, or dead-lettered after its worker died): the
 * video is marked FAILED if it is still queued or rendering, and its item leaves PRODUCING (to
 * review when it has a playable revision, else back to draft).
 */
export async function closeOpenVideo(
  prisma: Pick<PrismaClient, 'video' | 'contentItem'>,
  ownerId: string,
  videoId: string,
  error: string,
): Promise<void> {
  await prisma.video.updateMany({
    where: { id: videoId, ownerId, status: { in: ['QUEUED', 'RENDERING'] } },
    data: { status: 'FAILED', error },
  });
  const itemId = (
    await prisma.video.findFirst({
      where: { id: videoId, ownerId },
      select: { contentItemId: true },
    })
  )?.contentItemId;
  if (!itemId) return;
  const reviewable = await prisma.video.count({
    where: { ownerId, contentItemId: itemId, status: 'READY' },
  });
  await prisma.contentItem.updateMany({
    where: { id: itemId, ownerId, status: 'PRODUCING' },
    data: { status: reviewable ? 'IN_REVIEW' : 'DRAFT' },
  });
}

export function createRenderHandler({
  prisma,
  storage,
  adapters,
  logger,
  tempDir,
  nepaliVoice = null,
  songSoundfont = null,
}: RenderDeps): JobHandler {
  return async (job, _token, signal) => {
    const parsed = renderJobPayloadSchema.safeParse(job.data);
    if (!parsed.success || !parsed.data.generationJobId)
      throw new InvalidPayloadError('Invalid video.render payload');
    const { ownerId, generationJobId, data } = parsed.data;

    const gj = await prisma.generationJob.findFirst({ where: { id: generationJobId, ownerId } });
    /**
     * A render cancelled by the person: the job stays CANCELLED and the video is closed as failed,
     * so it no longer counts as "already rendering" and blocks every later render of the item.
     */
    const closeCancelled = async () => {
      await closeOpenVideo(prisma, ownerId, data.videoId, 'Cancelled');
      return { skipped: 'CANCELLED' };
    };
    if (gj?.status === 'CANCELLED') return closeCancelled();
    if (!gj || gj.status === 'SUCCEEDED') return { skipped: gj?.status ?? 'missing' };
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
    // Checked again here: a malformed brand kit renders the plain look rather than failing.
    const brandParsed = renderBrandSchema.safeParse(settings.brand);
    const brand = brandParsed.success ? (brandParsed.data ?? null) : null;
    const output = { width: settings.width, height: settings.height, fps: settings.fps };
    const sing = settings.song === true && content.data.mode === 'KIDS_RHYME';
    const targets: Target[] = [
      { preset: settings.preset ?? 'main', output, dir, up: '' },
      ...(settings.extraOutputs ?? []).map((f) => ({
        preset: f.preset,
        output: { width: f.width, height: f.height, fps: settings.fps },
        dir: join(dir, `format_${f.preset}`),
        up: '../',
      })),
    ];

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
      // Song mode: the narration is sung on the beat over an original nursery backing, and each
      // scene lasts as long as its part of the song. Otherwise scenes follow their voice-overs.
      let song: SongPlan | null = null;
      if (sing) {
        const planFile = join(dir, 'song', 'plan.json');
        if (await exists(join(dir, 'song', 'song.wav')))
          song = JSON.parse(await readFile(planFile, 'utf8')) as SongPlan;
        else {
          const sections = songSections(video.scenes).map((x) => ({
            ...x,
            visual: { kind: 'image' as const, path: '' },
          }));
          song = await makeSongAudio(
            {
              title: content.data.title,
              bpm: content.data.music.bpm || 100,
              sections,
              ...(songSoundfont ? { music: { soundfont: songSoundfont } } : {}),
              voice: {
                language: video.language === 'ne' ? 'ne' : 'en',
                signal,
                ...(video.language === 'ne' && nepaliVoice
                  ? { natural: { ...nepaliVoice, lengthScale: 1.08 } }
                  : {}),
              },
            },
            join(dir, 'song'),
          );
        }
        await progress(12);
      }
      const timeline = song
        ? sectionTimeline(song, output.fps)
        : planTimeline(
            video.scenes.map((s) => ({
              durationSec: s.plannedSec,
              voiceDurationSec: s.voiceAsset?.durationSec ?? null,
              transition: s.transition as Transition,
            })),
            output.fps,
          );

      // Scenes the video model could not animate (template motion in every format) and why.
      const stillOnly = new Set<number>();
      const notes: string[] = [];

      // Uploaded clips longer than their scene start at their best part, or where the person chose.
      // Planned for all scenes at once, so a resumed render picks the same parts again.
      const clipStart = new Map<number, number>();
      const uploads = new Map<string, { storageKey: string; scenes: number[] }>();
      video.scenes.forEach(({ visualAsset: a }, i) => {
        if (a.kind !== 'VIDEO' || a.origin !== 'UPLOADED') return;
        const u = uploads.get(a.id) ?? { storageKey: a.storageKey, scenes: [] };
        u.scenes.push(i);
        uploads.set(a.id, u);
      });
      for (const [id, u] of uploads) {
        const file = join(dir, `upload_${id}`);
        try {
          await writeFile(file, await storage.getBytes(u.storageKey));
          const starts = planClipStarts(
            await measureClip(file, { signal, timeoutMs: MEASURE_TIMEOUT_MS }),
            u.scenes.map((i) => ({
              duration: timeline.scenes[i]?.duration ?? 0,
              start: content.data.scenes[video.scenes[i]?.index ?? i]?.clipStartSec ?? null,
            })),
          );
          u.scenes.forEach((i, k) => clipStart.set(i, starts[k] ?? 0));
        } catch (err) {
          if (signal?.aborted) throw err;
          // Choosing a part is a nicety: a clip that cannot be measured plays from its chosen
          // start, or from its beginning.
          logger.warn({ assetId: id, err: (err as Error).message }, 'clip not measured');
          for (const i of u.scenes)
            clipStart.set(i, content.data.scenes[video.scenes[i]?.index ?? i]?.clipStartSec ?? 0);
        } finally {
          await rm(file, { force: true });
        }
      }

      // 1. Scene clips for every format (cached for resume).
      for (const [ti, tg] of targets.entries()) {
        await mkdir(tg.dir, { recursive: true });
        for (const [i, scene] of video.scenes.entries()) {
          if (signal?.aborted) throw new Error('Job cancelled');
          const t = timeline.scenes[i];
          if (!t) continue;
          const clipFile = join(tg.dir, `scene_${String(i)}.mp4`);
          if (await exists(`${clipFile}.done`)) continue;

          let input: { kind: 'image' | 'video'; path: string; start?: number };
          const visual = scene.visualAsset;
          if (visual.kind === 'VIDEO') {
            input = {
              kind: 'video',
              path: join(dir, `visual_${String(i)}.mp4`),
              start: clipStart.get(i) ?? 0,
            };
            await writeFile(input.path, await storage.getBytes(visual.storageKey));
          } else if (scene.mode === 'AI_ANIMATION' && !stillOnly.has(i)) {
            // AI animation: animate the still once; the clip is kept and reused by its generation key.
            // When the video model cannot (busy, no allowance, billing off, refused), the scene uses
            // template motion and the render still finishes, with a note (QA: Hybrid render FAILED).
            const motion = adapters.motion;
            const still = async (reason: string) => {
              stillOnly.add(i);
              notes.push(`Scene ${String(i + 1)}: ${reason}. Template motion was used instead.`);
              logger.warn({ videoId: video.id, scene: i + 1, reason }, 'AI animation skipped');
              // The scene list shows what was made, not what was asked for (QA: "AI" on a fallback).
              await prisma.videoScene.update({
                where: { id: scene.id },
                data: { mode: 'TEMPLATE' },
              });
              const path = join(dir, `visual_${String(i)}.${EXT[visual.mimeType] ?? 'png'}`);
              await writeFile(path, await storage.getBytes(visual.storageKey));
              return { kind: 'image' as const, path };
            };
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
            const animated = clip
              ? null
              : await motion
                  .animate(
                    {
                      image: await storage.getBytes(visual.storageKey),
                      mimeType: visual.mimeType,
                      prompt: scene.motionPrompt,
                      durationSec: t.duration,
                    },
                    signal,
                  )
                  .catch((err: unknown) => {
                    if (signal?.aborted || !(err instanceof MediaProviderError)) throw err;
                    return err;
                  });
            if (animated instanceof MediaProviderError)
              input = await still(animated.message.replace(/[.;]\s*$/, ''));
            else {
              if (!clip && animated) {
                const r = animated;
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
              if (!clip) return await fail('The animated clip could not be stored');
              await prisma.videoScene.update({
                where: { id: scene.id },
                data: { clipAssetId: clip.id },
              });
              input = { kind: 'video', path: join(dir, `clip_${String(i)}.mp4`) };
              await writeFile(input.path, await storage.getBytes(clip.storageKey));
            }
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
            tg.output,
            { signal },
            content.data.scenes[scene.index]?.shade ?? null,
          );
          await writeFile(`${clipFile}.done`, '');
          await progress(5 + ((ti + (i + 1) / n) / targets.length) * 60);
        }
      }

      // 2. Narration, captions and text overlays, timed to the final timeline.
      const narration: { file: string; start: number }[] = song
        ? [{ file: 'song/song.wav', start: 0 }]
        : [];
      const segments = [];
      for (const [i, scene] of video.scenes.entries()) {
        const t = timeline.scenes[i];
        const voice = scene.voiceAsset;
        if (song || !t || !voice) continue;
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
      // Sung lyrics: one caption per line, for the subtitle file and the checks.
      const cues = song
        ? song.lines
            .filter((l) => l.text.trim())
            .map((l, index) => ({ index: index + 1, start: l.start, end: l.end, text: l.text }))
        : buildCues(segments);
      const first = timeline.scenes[0];
      const layers = targets.map((tg) =>
        buildAss({
          width: tg.output.width,
          height: tg.output.height,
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
          highlightWords: settings.burnSubtitles && settings.highlightWords === true,
          watermark:
            settings.watermark?.kind === 'TEXT'
              ? { ...settings.watermark, end: timeline.total }
              : null,
          brand: brand
            ? {
                accentColor: brand.accentColor,
                captionStyle: brand.captionStyle,
                // The last 2.5 s (never more than half of a short video).
                endCard: brand.endCard
                  ? {
                      text: brand.endCard,
                      start: Math.max(0, timeline.total - Math.min(2.5, timeline.total / 2)),
                      end: timeline.total,
                    }
                  : null,
              }
            : null,
        }),
      );
      // A logo is checked again here: still the owner's own, ready image.
      let logo: { file: string; position: WatermarkCorner } | null = null;
      if (settings.watermark?.kind === 'LOGO') {
        const asset = await prisma.asset.findFirst({
          where: {
            id: settings.watermark.assetId,
            ownerId,
            kind: 'IMAGE',
            status: 'READY',
            deletedAt: null,
          },
        });
        if (!asset) return await fail('The watermark logo is no longer one of your ready images');
        const file = `logo.${EXT[asset.mimeType] ?? 'png'}`;
        await writeFile(join(dir, file), await storage.getBytes(asset.storageKey));
        logo = { file, position: settings.watermark.position };
      }
      for (const [ti, tg] of targets.entries())
        await writeFile(
          join(tg.dir, 'text.ass'),
          song
            ? buildSongAss(song, {
                width: tg.output.width,
                height: tg.output.height,
                ...(brand?.accentColor ? { highlight: brand.accentColor } : {}),
              })
            : (layers[ti]?.ass ?? ''),
        );

      // Original music and sound effects, made here from the script's choices.
      const mood = content.data.music.mood;
      let music: { file: string; volume: number } | null = null;
      // A song carries its own backing, meows and claps.
      if (!song && settings.music !== false && mood !== 'NONE') {
        await synthMusic(mood, content.data.music.bpm, timeline.total, join(dir, 'music.wav'), {
          signal,
        });
        music = { file: 'music.wav', volume: settings.musicVolume ?? 0.35 };
      }
      const sfx: { file: string; start: number }[] = [];
      if (!song && settings.soundEffects !== false) {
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

      // 3. Compose, encode and check every format.
      const finals: { tg: Target; result: ReturnType<typeof validateOutput> }[] = [];
      for (const [ti, tg] of targets.entries()) {
        await composeVideo(
          {
            clips: video.scenes.map((_, i) => `scene_${String(i)}.mp4`),
            timeline,
            narration: narration.map((x) => ({ ...x, file: tg.up + x.file })),
            ass: 'text.ass',
            music: music ? { ...music, file: tg.up + music.file } : null,
            sfx: sfx.map((x) => ({ ...x, file: tg.up + x.file })),
            logo: logo ? { ...logo, file: tg.up + logo.file } : null,
            out: 'final.mp4',
            output: tg.output,
            cwd: tg.dir,
          },
          // A long video takes longer to encode on a small server.
          { signal, timeoutMs: Math.max(15 * 60_000, timeline.total * 8_000) },
        );
        const finalPath = join(tg.dir, 'final.mp4');
        const result = validateOutput(
          await probe(finalPath),
          {
            ...tg.output,
            durationSec: timeline.total,
            cues,
            margins: song ? null : (layers[ti]?.margins ?? { side: 0, top: 0, bottom: 0 }),
          },
          await decodeCheck(finalPath),
        );
        if (!result.passed)
          return await fail(
            `The ${ti === 0 ? '' : `${tg.preset} `}render failed technical checks: ${result.checks
              .filter((c) => !c.passed)
              .map((c) => c.name)
              .join(', ')}`,
            result as unknown as Prisma.InputJsonValue,
          );
        await extractPoster(finalPath, Math.min(1, timeline.total / 2), join(tg.dir, 'poster.jpg'));
        finals.push({ tg, result });
        await progress(75 + ((ti + 1) / targets.length) * 15);
      }
      const finalPath = join(dir, 'final.mp4');
      const result = finals[0]?.result;
      if (!result) return await fail('The render produced no file');

      // Cancelled while rendering: keep nothing, never report it as finished.
      const now = await prisma.generationJob.findFirst({
        where: { id: gj.id },
        select: { status: true },
      });
      if (now?.status === 'CANCELLED') {
        await cleanup();
        return await closeCancelled();
      }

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
      // A designed thumbnail (P24-06): the poster frame with the script's thumbnail text. It is a
      // nice-to-have, so a failure here is logged and never fails the render.
      const thumbText = (content.data.metadata.thumbnailText || content.data.title).trim();
      let thumbnailAssetId: string | null = null;
      try {
        // A clean frame: scene clips have no burned-in text yet (that is added when composing),
        // so the headline is the only text. The first point of the video, else the first scene.
        const pick = Math.max(
          0,
          content.data.scenes.findIndex((x) => x.kind === 'POINT'),
        );
        let frame = 'poster.jpg';
        try {
          await extractPoster(
            join(dir, `scene_${String(pick)}.mp4`),
            Math.min(1.5, (timeline.scenes[pick]?.duration ?? 2) / 2),
            join(dir, 'thumb-frame.jpg'),
          );
          frame = 'thumb-frame.jpg';
        } catch {
          // Keep the poster.
        }
        await renderThumbnail({
          frame,
          out: 'thumbnail.jpg',
          dir,
          width: output.width,
          height: output.height,
          text: thumbText,
          ...(brand ? { color: brand.accentColor } : {}),
        });
        const size = thumbnailSize(output.width, output.height);
        const thumb = await store(
          new Uint8Array(await readFile(join(dir, 'thumbnail.jpg'))),
          'image/jpeg',
          'IMAGE',
          {
            title: `Thumbnail · ${label}`,
            tags: ['thumbnail'],
            projectId,
            width: size.width,
            height: size.height,
            provider: 'uvs',
            model: 'ffmpeg-thumbnail-1',
            license: 'Frame from the rendered video with the script’s thumbnail text',
            metadata: { videoId: video.id, text: thumbText },
          },
        );
        thumbnailAssetId = thumb.id;
      } catch (err) {
        logger.warn({ videoId: video.id, reason: (err as Error).message }, 'thumbnail not made');
      }
      // Extra formats: their own file and poster, same revision, same subtitles.
      const formats: Prisma.VideoFormatCreateManyInput[] = [];
      for (const { tg, result: checks } of finals.slice(1)) {
        const bytes = new Uint8Array(await readFile(join(tg.dir, 'final.mp4')));
        const fLabel = `${label} · ${tg.preset}`;
        const file = await store(bytes, 'video/mp4', 'VIDEO', {
          title: fLabel,
          tags: ['render', video.language, tg.preset],
          projectId,
          durationSec: timeline.total,
          width: tg.output.width,
          height: tg.output.height,
          language: video.language,
          provider: 'uvs',
          model: 'ffmpeg-composer-1',
          license: 'Rendered from this project’s assets; check each source asset’s licence',
          metadata: { videoId: video.id, revision: video.revision, preset: tg.preset },
        });
        const fPoster = await store(
          new Uint8Array(await readFile(join(tg.dir, 'poster.jpg'))),
          'image/jpeg',
          'IMAGE',
          {
            title: `Poster · ${fLabel}`,
            tags: ['poster'],
            projectId,
            width: tg.output.width,
            height: tg.output.height,
            provider: 'uvs',
            model: 'ffmpeg-composer-1',
            license: 'Frame from the rendered video',
            metadata: { videoId: video.id, preset: tg.preset },
          },
        );
        formats.push({
          ownerId,
          videoId: video.id,
          preset: tg.preset,
          width: tg.output.width,
          height: tg.output.height,
          outputAssetId: file.id,
          posterAssetId: fPoster.id,
          checksum: sha256(bytes),
          durationSec: timeline.total,
          sizeBytes: bytes.byteLength,
          validation: checks as unknown as Prisma.InputJsonValue,
        });
      }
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
        prisma.videoFormat.deleteMany({ where: { videoId: video.id } }),
        prisma.videoFormat.createMany({ data: formats }),
        prisma.video.update({
          where: { id: video.id },
          data: {
            status: 'READY',
            outputAssetId: out.id,
            posterAssetId: poster.id,
            thumbnailAssetId,
            subtitleAssetId: subs.id,
            checksum,
            durationSec: timeline.total,
            sizeBytes: mp4.byteLength,
            validation: (notes.length
              ? { ...result, notes }
              : result) as unknown as Prisma.InputJsonValue,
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
      // A provider that stayed busy through every try: autopilot tries again later.
      if (last) return fail(err instanceof MediaProviderError ? markTemporary(message) : message);
      // Keep the folder: the retry resumes from the scenes already rendered.
      await prisma.generationJob.update({ where: { id: gj.id }, data: { error: message } });
      throw new Error(message, { cause: err });
    }
  };
}
