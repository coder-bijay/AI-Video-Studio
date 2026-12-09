/**
 * Video worker — Phases 8 and 9.
 * Per scene: narration (ElevenLabs, reused if already generated), visuals
 * (user asset / AI image / template motion), then FFmpeg composition,
 * subtitles, technical validation, upload and checksum. Each render is an
 * immutable revision; temp files are always cleaned up.
 */
import './tracing';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  applyPronunciation,
  createImageGen,
  createVideoGen,
  createStockImageProvider,
  findPublicDomainPhoto,
  createVoiceProvider,
  narrationKey,
  resolveVoiceSettings,
  type VoiceSettingsInput,
} from '@avs/ai-core';
import { loadConfig } from '@avs/config';
import { getPrisma, timed, trackJob, type JobContext } from '@avs/database';
import { createLogger } from '@avs/logger';
import {
  ACCOUNT_DELETION_JOB,
  ASSET_SCAN_JOB,
  UnrecoverableError,
  createRedis,
  AUTO_RETRY_MARK,
  createWorker,
  QUEUES,
  QueueClient,
  RETENTION_JOB,
  retryDelayMs,
  retryWait,
  scheduleRepeating,
  type Job,
} from '@avs/queue';
import type { AccountDeletionPayload, AssetScanPayload, ImportAssetPayload, OutputSettings, ProducePayload, RenderPayload } from '@avs/shared-types';
import { EXTRA_FORMATS, sceneSecondsForAudio } from '@avs/shared-types';
import { DownloadTooLargeError, safeFetch, ScanRefusedError, scanStream, UnsafeUrlError } from '@avs/net';
import { ObjectStorage, sha256, sniffMime } from '@avs/storage';
import { prismaAccountDeletionStore, runAccountDeletion } from './account-deletion';
import { makeSceneImage, prismaAiImageStore } from './ai-image';
import { makeSceneClip } from './ai-clip';
import { prismaAssetScanStore, runAssetScan } from './asset-scan';
import { prismaRetentionStore, runRetention } from './retention';
import { prepareVideo, ProduceError } from './produce';
import { importStockImage, prismaStockImportStore, STOCK_MAX_BYTES, StockImportError, type StockImportDeps } from './stock-import';
import {
  buildVtt,
  photoMotion,
  extractFrame,
  fitFrame,
  makeThumbnail,
  probe,
  renderScenes,
  thumbnailTime,
  validateOutput,
  validateVtt,
  type MusicInput,
  type SceneRenderInput,
  type Watermark,
} from '@avs/video-core';

const cfg = loadConfig();
const log = createLogger('video-worker');
const db = getPrisma();
const storage = new ObjectStorage({
  endpoint: cfg.S3_ENDPOINT,
  region: cfg.S3_REGION,
  bucket: cfg.S3_BUCKET,
  accessKeyId: cfg.S3_ACCESS_KEY,
  secretAccessKey: cfg.S3_SECRET_KEY,
});
const voice = createVoiceProvider(cfg);
const stock = createStockImageProvider(cfg);
const stockStore = prismaStockImportStore(db);
/** Null when IMAGE_PROVIDER=none or no OpenAI/Gemini key is set. */
const imageGen = createImageGen(cfg);
const aiImageStore = prismaAiImageStore(db);
/** Null when clips are off (VIDEO_PROVIDER=none, no AI pictures, or AI_VIDEO_MAX_SCENES=0). */
const videoGen = cfg.AI_VIDEO_MAX_SCENES > 0 ? createVideoGen(cfg, imageGen?.generator.name ?? null) : null;
const aiClipStore = prismaAiImageStore(db, 'VIDEO');

/** Runs one FFmpeg step on in-memory bytes in a throwaway folder. */
async function withTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  await mkdir(cfg.TEMP_STORAGE_PATH, { recursive: true });
  const dir = await mkdtemp(join(cfg.TEMP_STORAGE_PATH, 'clip-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
/** Null when MALWARE_SCAN=off. */
const scanner =
  cfg.MALWARE_SCAN === 'clamav' ? (data: AsyncIterable<Uint8Array> | Uint8Array) => scanStream(data, { host: cfg.CLAMAV_HOST, port: cfg.CLAMAV_PORT }) : null;

/** Everything a stock import needs (shared by the import job and auto mode). */
function stockDeps(provider: NonNullable<typeof stock>, progress?: StockImportDeps['progress']): StockImportDeps {
  return {
    provider,
    download: async (url) => (await safeFetch(url, { maxBytes: STOCK_MAX_BYTES, timeoutMs: 30_000, accept: 'image/*' })).body,
    keyFor: (o, pr, ext) => storage.keyFor(o, pr, ext),
    put: async (key, body, type) => {
      await storage.put(key, body, type);
    },
    // Scanned in memory before anything is stored.
    scan: scanner ?? undefined,
    store: stockStore,
    progress,
  };
}

/**
 * Auto thumbnail for every validated render: a frame plus the script's thumbnail text, stored as an
 * image in the project's library (tagged "thumbnail"). Never fails the render.
 */
async function storeThumbnail(o: {
  ownerId: string;
  projectId: string;
  videoId: string;
  revision: number;
  videoPath: string;
  durationSec: number;
  text: string;
  work: string;
}) {
  try {
    const out = await makeThumbnail(o.videoPath, join(o.work, 'thumb.jpg'), o.text, {
      atSec: thumbnailTime(o.durationSec),
      ffmpeg: cfg.FFMPEG_PATH,
      fontFile: cfg.FONT_FILE || undefined,
    });
    const buf = await readFile(out);
    if (sniffMime(buf.subarray(0, 16)) !== 'image/jpeg') throw new Error('Thumbnail is not a JPEG');
    const key = storage.keyFor(o.ownerId, o.projectId, 'jpg');
    const put = await storage.put(key, buf, 'image/jpeg');
    await db.asset.create({
      data: {
        ownerId: o.ownerId,
        projectId: o.projectId,
        type: 'IMAGE',
        storageKey: key,
        mimeType: 'image/jpeg',
        size: put.size,
        checksum: put.checksum,
        confirmed: true,
        provider: 'ffmpeg',
        license: 'provider-generated',
        tags: ['thumbnail'],
        generation: { videoId: o.videoId, revision: o.revision, kind: 'thumbnail' },
      },
    });
  } catch (e) {
    log.warn('thumbnail failed', { videoId: o.videoId, err: (e as Error).message });
  }
}

/** Auto mode stops and says why when making the video fails for good (or fails its checks). */
async function stopAuto(itemId: string, reason: string) {
  await db.contentItem.updateMany({ where: { id: itemId, mode: 'AUTO' }, data: { autoStage: 'stopped', autoError: reason } });
}

/** Enqueues auto mode's next run on the content queue (only for scheduled retries). */
let autopilotQueue: QueueClient | null = null;

/**
 * Making the video failed for good: a passing failure (voice or picture service busy, a limit,
 * a dropped connection) is retried by itself later; anything else stops for the owner.
 */
async function stopOrRetryProduce(p: ProducePayload, e: unknown) {
  const retries = await db.generationJob.count({
    where: {
      type: 'AUTOPILOT',
      entityType: 'ContentItem',
      entityId: p.entityId,
      provider: AUTO_RETRY_MARK,
      createdAt: { gte: new Date(Date.now() - 24 * 3600_000) },
    },
  });
  const delay = e instanceof UnrecoverableError ? null : retryDelayMs(e, retries);
  if (delay === null) return stopAuto(p.entityId, `Making the video did not finish: ${failureText(e)}. Press “Continue automatically” to try again.`);
  await stopAuto(
    p.entityId,
    `Making the video did not finish: ${failureText(e).replace(/\.$/, '')}. ${retryWait(delay)} — nothing to do. Or press “Continue automatically” to try now.`,
  );
  const correlationId = randomUUID();
  const job = await db.generationJob.create({
    data: {
      ownerId: p.ownerId,
      type: 'AUTOPILOT',
      entityType: 'ContentItem',
      entityId: p.entityId,
      correlationId,
      provider: AUTO_RETRY_MARK,
      message: 'Auto mode: retry scheduled',
    },
  });
  autopilotQueue ??= new QueueClient(createRedis(cfg.REDIS_URL));
  await autopilotQueue.enqueue(
    'autopilot',
    { schemaVersion: 1, correlationId, ownerId: p.ownerId, entityId: p.entityId, jobId: job.id, retry: true },
    { delay },
  );
}
const failureText = (e: unknown) => (e instanceof Error ? e.message.slice(0, 300) : 'unknown error');

/** Auto mode: script → scene media (own photos, then checked AI pictures, then free stock photos) → render. */
async function produce(p: ProducePayload, ctx: JobContext) {
  await ctx.progress(2, 'Finding photos for each scene');
  const started = Date.now();
  const prepared = await prepareVideo(p, {
    db,
    aiImage: imageGen
      ? (scene, brief) =>
          makeSceneImage(scene, brief, {
            ...imageGen,
            store: aiImageStore,
            keyFor: (o, pr, ext) => storage.keyFor(o, pr, ext),
            put: async (key, body, type) => {
              await storage.put(key, body, type);
            },
            scan: scanner ?? undefined,
            warn: (m, d) => log.warn(m, { ...d, scriptVersionId: p.scriptVersionId }),
          })
      : undefined,
    maxClips: cfg.AI_VIDEO_MAX_SCENES,
    aiClip:
      imageGen && videoGen
        ? (scene, brief) =>
            makeSceneClip(scene, brief, {
              generator: videoGen,
              judge: imageGen.judge,
              store: aiClipStore,
              picture: async (assetId) => {
                const a = await db.asset.findFirstOrThrow({ where: { id: assetId, ownerId: p.ownerId, confirmed: true, type: 'IMAGE' } });
                return { data: await storage.getBuffer(a.storageKey), mimeType: a.mimeType };
              },
              fitFrame: (picture, width, height) =>
                withTemp(async (dir) => {
                  await writeFile(join(dir, 'in'), picture);
                  await fitFrame(join(dir, 'in'), join(dir, 'frame.png'), width, height, cfg.FFMPEG_PATH);
                  return readFile(join(dir, 'frame.png'));
                }),
              inspect: (clip) =>
                withTemp(async (dir) => {
                  const file = join(dir, 'clip.mp4');
                  await writeFile(file, clip);
                  const info = await probe(file, cfg.FFMPEG_PATH.replace(/ffmpeg$/, 'ffprobe'));
                  if (!info.width || !info.height) throw new Error('no video stream');
                  await extractFrame(file, join(dir, 'still.png'), info.durationSec / 2, cfg.FFMPEG_PATH);
                  return { durationSec: info.durationSec, frame: await readFile(join(dir, 'still.png')) };
                }),
              keyFor: (o, pr, ext) => storage.keyFor(o, pr, ext),
              put: async (key, body, type) => {
                await storage.put(key, body, type);
              },
              scan: scanner ?? undefined,
              warn: (m, d) => log.warn(m, { ...d, scriptVersionId: p.scriptVersionId }),
            })
        : undefined,
    findStock: stock ? async (sceneText, topic, exclude) => (await findPublicDomainPhoto(stock, sceneText, topic, exclude))?.id ?? null : undefined,
    importStock: stock
      ? async (ownerId, projectId, externalId) => (await importStockImage({ ownerId, projectId, externalId, publicDomainOnly: true }, stockDeps(stock))).assetId
      : undefined,
    warn: (m, d) => log.warn(m, { ...d, scriptVersionId: p.scriptVersionId }),
  }).catch((e: unknown) => {
    if (e instanceof ProduceError) throw new UnrecoverableError(e.message);
    throw e;
  });
  if (prepared.aiGenerated && imageGen) {
    await ctx.usage({ provider: imageGen.generator.name, operation: 'image-generate', units: prepared.aiGenerated, latencyMs: Date.now() - started });
  }
  if (prepared.aiClipsGenerated && videoGen) {
    await ctx.usage({ provider: videoGen.name, operation: 'video-generate', units: prepared.aiClipsGenerated, latencyMs: Date.now() - started });
  }
  if (prepared.stockScenes) await ctx.usage({ provider: 'openverse', operation: 'stock-import', units: prepared.stockScenes, latencyMs: Date.now() - started });
  await render({ ...p, videoId: prepared.videoId }, ctx);
}

async function render(p: RenderPayload, ctx: JobContext) {
  const video = await db.video.findUniqueOrThrow({
    where: { id: p.videoId },
    include: { scenes: { orderBy: { order: 'asc' }, include: { asset: true } }, scriptVersion: { include: { script: { include: { contentItem: true } } } } },
  });
  if (video.renderStatus === 'READY') return; // idempotent re-delivery
  const item = video.scriptVersion.script.contentItem;
  const lang = video.scriptVersion.language as 'en' | 'ne';
  // Same resolver as the API preview: item → rule override → project → default.
  const [project, overrides] = await Promise.all([
    db.project.findUniqueOrThrow({ where: { id: item.projectId }, select: { settings: true } }),
    db.projectRuleOverride.findMany({ where: { projectId: item.projectId } }),
  ]);
  const voiceSettings = resolveVoiceSettings({
    projectSettings: project.settings as Record<string, unknown>,
    overrides: overrides.map((o) => ({ ruleSetId: o.ruleSetId, version: o.version, override: o.override as Record<string, unknown> })),
    item: item.voiceSettings as VoiceSettingsInput | null,
  });
  await mkdir(cfg.TEMP_STORAGE_PATH, { recursive: true });
  const work = await mkdtemp(join(cfg.TEMP_STORAGE_PATH, 'render-'));

  try {
    await db.video.update({ where: { id: video.id }, data: { renderStatus: 'GENERATING_ASSETS', error: null } });
    const inputs: SceneRenderInput[] = [];
    const output = video.outputSettings as unknown as OutputSettings;
    const ffprobe = cfg.FFMPEG_PATH.replace(/ffmpeg$/, 'ffprobe');
    /** Seconds of recorded narration per scene (0 = none), so captions follow the voice. */
    const spokenSecs: number[] = [];

    for (const [i, s] of video.scenes.entries()) {
      await ctx.progress((60 * i) / video.scenes.length, `Preparing scene ${s.order}`);
      const input: SceneRenderInput = {
        order: s.order,
        durationSec: s.durationSec,
        onScreenText: s.onScreenText,
        transition: s.transition,
        // A photo becomes a moving shot: the script's motion hint, else a different move per scene.
        motion: photoMotion(s.order, s.motionPrompt),
      };
      if (i === 0 && output.titleCard !== false) {
        // Only the video's own title: the project name is the owner's folder, not part of the video.
        const title = (video.scriptVersion.content as unknown as { title?: string }).title?.trim();
        if (title) input.lowerThird = { title, subtitle: null };
      }

      // Visual: user/AI asset if attached (re-sniffed by magic bytes), else template motion.
      if (s.asset) {
        // Defence in depth: the API already checks this when the scene is edited.
        if (s.asset.ownerId !== p.ownerId || !s.asset.confirmed) throw new Error(`Scene ${s.order} uses an asset that is not available to this owner`);
        const buf = await storage.getBuffer(s.asset.storageKey);
        const mime = sniffMime(buf.subarray(0, 16));
        if (mime !== s.asset.mimeType) throw new Error(`Asset ${s.asset.id} content does not match its declared type`);
        const path = join(work, `asset-${s.order}`);
        await writeFile(path, buf);
        if (mime.startsWith('image/')) input.imagePath = path;
        else if (mime === 'video/mp4') input.videoPath = path;
      }

      // Narration: reuse a successful earlier generation for identical text + voice.
      if (voice && s.narration.trim()) {
        // Pronunciation changes only what is spoken; subtitles keep the script's words.
        const spoken = applyPronunciation(s.narration, voiceSettings.pronunciation);
        const prompt = narrationKey(voice.model, lang, voiceSettings, spoken);
        const existing = await db.asset.findFirst({ where: { ownerId: p.ownerId, type: 'AUDIO', provider: voice.name, prompt, confirmed: true } });
        let audio: Buffer;
        if (existing) audio = await storage.getBuffer(existing.storageKey);
        else {
          audio = await timed(
            ctx,
            {
              provider: voice.name,
              model: voice.model,
              operation: 'tts',
              units: spoken.length,
              unitType: 'characters',
              projectId: item.projectId,
            },
            () => voice.synthesize(spoken, { voiceId: voiceSettings.voiceId, language: lang, pace: voiceSettings.pace }),
          );
          const key = storage.keyFor(p.ownerId, item.projectId, 'mp3');
          const put = await storage.put(key, audio, 'audio/mpeg');
          await db.asset.create({
            data: {
              ownerId: p.ownerId,
              projectId: item.projectId,
              type: 'AUDIO',
              storageKey: key,
              mimeType: 'audio/mpeg',
              size: put.size,
              checksum: put.checksum,
              confirmed: true,
              provider: voice.name,
              model: voice.model,
              prompt,
              license: 'provider-generated',
              generation: {
                jobId: p.jobId,
                videoId: video.id,
                scene: s.order,
                voiceId: voiceSettings.voiceId,
                pace: voiceSettings.pace,
                voiceSource: voiceSettings.source,
              },
            },
          });
        }
        input.audioPath = join(work, `voice-${s.order}.mp3`);
        await writeFile(input.audioPath, audio);
        // The recorded words decide: a scene shorter than its narration is lengthened, never cut off.
        const spokenSec = await probe(input.audioPath, ffprobe)
          .then((r) => r.durationSec)
          .catch(() => 0);
        spokenSecs[i] = spokenSec;
        // Words decide the length both ways; a video clip keeps a longer planned length.
        const fitted = sceneSecondsForAudio(s.durationSec, spokenSec, { keepLonger: !!input.videoPath });
        if (fitted !== s.durationSec) {
          log.info('scene timed to its narration', { videoId: video.id, scene: s.order, from: s.durationSec, to: fitted });
          input.durationSec = fitted;
          await db.videoScene.update({ where: { id: s.id }, data: { durationSec: fitted } });
        }
      }
      inputs.push(input);
    }

    // Subtitles (timed from the final scene durations), stored as their own asset.
    const vtt = buildVtt(video.scenes.map((s, i) => ({ ...s, durationSec: inputs[i]?.durationSec ?? s.durationSec, spokenSec: spokenSecs[i] })));
    const vttPath = join(work, 'subs.vtt');
    await writeFile(vttPath, vtt);

    await db.video.update({ where: { id: video.id }, data: { renderStatus: 'RENDERING' } });
    // Watermark: text as is; a logo only when it is still the owner's own checked image.
    let watermark: Watermark | null = null;
    const mark = output.watermark;
    if (mark?.logoAssetId) {
      const logo = await db.asset.findFirst({ where: { id: mark.logoAssetId, ownerId: p.ownerId, confirmed: true, type: 'IMAGE' } });
      const buf = logo ? await storage.getBuffer(logo.storageKey) : null;
      const mime = buf ? sniffMime(buf.subarray(0, 16)) : null;
      if (buf && mime?.startsWith('image/')) {
        const logoPath = join(work, 'watermark-logo');
        await writeFile(logoPath, buf);
        watermark = { logoPath, corner: mark.corner };
      } else if (mark.text) watermark = { text: mark.text, corner: mark.corner };
      else log.warn('watermark logo is no longer available; rendering without it', { videoId: video.id });
    } else if (mark?.text) watermark = { text: mark.text, corner: mark.corner };

    // Background music: the owner's own audio (still theirs, still audio) or a track made for this video.
    let music: MusicInput | null = null;
    const tune = output.music;
    if (tune?.source === 'upload' && tune.assetId) {
      const track = await db.asset.findFirst({ where: { id: tune.assetId, ownerId: p.ownerId, confirmed: true, type: 'AUDIO' } });
      if (track) {
        const trackPath = join(work, 'music-track');
        await writeFile(trackPath, await storage.getBuffer(track.storageKey));
        music = { path: trackPath, volume: tune.volume };
      } else {
        log.warn('music track is no longer available; using a generated one', { videoId: video.id });
        music = { mood: tune.mood, volume: tune.volume };
      }
    } else if (tune?.source === 'generated') music = { mood: tune.mood, volume: tune.volume };

    const extra = (output.extraFormats ?? []).filter((f) => f in EXTRA_FORMATS);
    // The main file gets most of the bar; each extra format the same share of what is left.
    const span = 30 / (1 + extra.length);
    const renderOpts = {
      music,
      ffmpeg: cfg.FFMPEG_PATH,
      output,
      fontFile: cfg.FONT_FILE || undefined,
      template: output.template,
      watermark,
      subtitlesPath: (output.captions ?? cfg.BURN_SUBTITLES) ? vttPath : undefined,
      onScene: (i: number) => ctx.progress(60 + (span * i) / inputs.length, `Rendering scene ${i + 1}`),
    };
    const outPath = await renderScenes(inputs, work, renderOpts);

    await db.video.update({ where: { id: video.id }, data: { renderStatus: 'VALIDATING' } });
    const info = await probe(outPath, ffprobe);
    // Checked against what was rendered: scenes may have grown to fit their words.
    const renderedSec = Math.round(inputs.reduce((n, x) => n + x.durationSec, 0) * 10) / 10;
    const issues = [...validateOutput(info, { ...output, targetDurationSec: renderedSec }), ...validateVtt(vtt, info.durationSec)];

    // Extra formats: the same scenes, voice and music in another frame, each checked like the main
    // file. One failing format fails the revision, so an approval always covers every file.
    const formats: { preset: string; width: number; height: number; storageKey: string; checksum: string; durationSec: number; validation: unknown[] }[] = [];
    for (const [n, preset] of extra.entries()) {
      const f = EXTRA_FORMATS[preset];
      const fOutput = { ...output, width: f.width, height: f.height };
      const dir = join(work, `format-${preset}`);
      await mkdir(dir, { recursive: true });
      const path = await renderScenes(inputs, dir, {
        ...renderOpts,
        output: fOutput,
        onScene: (i: number) => ctx.progress(60 + span * (n + 1) + (span * i) / inputs.length, `${f.label}: scene ${i + 1}`),
      });
      const fInfo = await probe(path, ffprobe);
      const fIssues = validateOutput(fInfo, { ...fOutput, targetDurationSec: renderedSec }).map((x) => ({ ...x, message: `${f.label}: ${x.message}` }));
      issues.push(...fIssues);
      const fBuf = await readFile(path);
      const fKey = storage.keyFor(p.ownerId, item.projectId, 'mp4');
      const fPut = await storage.put(fKey, fBuf, 'video/mp4');
      await db.asset.create({
        data: {
          ownerId: p.ownerId,
          projectId: item.projectId,
          type: 'VIDEO',
          storageKey: fKey,
          mimeType: 'video/mp4',
          size: fPut.size,
          checksum: fPut.checksum,
          confirmed: true,
          provider: 'ffmpeg',
          tags: [preset],
          generation: { videoId: video.id, revision: video.revision, format: preset },
        },
      });
      formats.push({
        preset,
        width: f.width,
        height: f.height,
        storageKey: fKey,
        checksum: sha256(fBuf),
        durationSec: fInfo.durationSec,
        validation: JSON.parse(JSON.stringify(fIssues)) as unknown[],
      });
    }

    const buf = await readFile(outPath);
    if (!issues.length) {
      await ctx.progress(95, 'Making the thumbnail');
      const content = video.scriptVersion.content as unknown as { title?: string; metadata?: { thumbnailText?: string } };
      await storeThumbnail({
        ownerId: p.ownerId,
        projectId: item.projectId,
        videoId: video.id,
        revision: video.revision,
        videoPath: outPath,
        durationSec: info.durationSec,
        text: content.metadata?.thumbnailText?.trim() || content.title || item.topic || '',
        work,
      });
    }
    const key = storage.keyFor(p.ownerId, item.projectId, 'mp4');
    const put = await storage.put(key, buf, 'video/mp4');
    const subKey = storage.keyFor(p.ownerId, item.projectId, 'vtt');
    const sub = await storage.put(subKey, Buffer.from(vtt), 'text/vtt');
    await db.asset.createMany({
      data: [
        {
          ownerId: p.ownerId,
          projectId: item.projectId,
          type: 'VIDEO',
          storageKey: key,
          mimeType: 'video/mp4',
          size: put.size,
          checksum: put.checksum,
          confirmed: true,
          provider: 'ffmpeg',
          generation: { videoId: video.id, revision: video.revision },
        },
        {
          ownerId: p.ownerId,
          projectId: item.projectId,
          type: 'SUBTITLE',
          storageKey: subKey,
          mimeType: 'text/vtt',
          size: sub.size,
          checksum: sub.checksum,
          confirmed: true,
          provider: 'avs',
          tags: [lang],
          generation: { videoId: video.id, revision: video.revision },
        },
      ],
    });

    await db.$transaction([
      // A re-render of the same revision replaces its formats with this render's.
      db.videoFormat.deleteMany({ where: { videoId: video.id } }),
      db.videoFormat.createMany({ data: formats.map((f) => ({ ...f, videoId: video.id, validation: f.validation as object[] })) }),
    ]);
    await db.video.update({
      where: { id: video.id },
      data: {
        storageKey: key,
        checksum: sha256(buf),
        durationSec: info.durationSec,
        validation: JSON.parse(JSON.stringify(issues)),
        renderStatus: issues.length ? 'FAILED' : 'READY',
        error: issues.length ? `Validation failed: ${issues.map((i) => i.message).join('; ')}` : null,
      },
    });
    if (issues.length && item.mode === 'AUTO') {
      await stopAuto(
        item.id,
        `The video did not pass its checks: ${issues
          .map((i) => i.message)
          .join('; ')
          .slice(0, 300)}. Open the Video & review step to edit a scene and render again.`,
      );
    }
    // Auto mode stops here: approval is always the owner's own decision.
    if (!issues.length)
      await db.contentItem.update({ where: { id: item.id }, data: { status: 'IN_REVIEW', ...(item.mode === 'AUTO' ? { autoStage: 'review' } : {}) } });
  } catch (e) {
    await db.video.update({ where: { id: video.id }, data: { renderStatus: 'FAILED', error: e instanceof Error ? e.message.slice(0, 500) : 'Render failed' } });
    throw e;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

createWorker(
  QUEUES.VIDEO,
  async (job: Job) => {
    if (job.name === 'import-asset') {
      const p = job.data as ImportAssetPayload;
      log.info('stock import started', { jobId: p.jobId, provider: p.provider, correlationId: p.correlationId });
      await trackJob(db, p.jobId, p.ownerId, async (ctx) => {
        if (!stock) throw new Error('Stock images are turned off (STOCK_IMAGE_PROVIDER=none)');
        const started = Date.now();
        // Public domain only whatever the payload says (docs/media-rights.md).
        const r = await importStockImage(
          { ...p, publicDomainOnly: true },
          stockDeps(stock, (pct, msg) => ctx.progress(pct, msg)),
        ).catch((e: unknown) => {
          // Retrying cannot fix these; network errors and 429s are retried with backoff.
          if (e instanceof StockImportError || e instanceof UnsafeUrlError || e instanceof DownloadTooLargeError || e instanceof ScanRefusedError)
            throw new UnrecoverableError(e.message);
          throw e;
        });
        if (!r.reused) await ctx.usage({ provider: 'openverse', operation: 'stock-import', projectId: p.projectId, latencyMs: Date.now() - started });
        await ctx.progress(100, r.reused ? 'Already in your library' : 'Added to your library');
      });
      return;
    }
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    if (job.name === 'produce') {
      const p = job.data as ProducePayload;
      log.info('auto produce started', { jobId: p.jobId, scriptVersionId: p.scriptVersionId, correlationId: p.correlationId });
      await trackJob(db, p.jobId, p.ownerId, (ctx) => produce(p, ctx)).catch(async (e: unknown) => {
        if (lastAttempt || e instanceof UnrecoverableError) await stopOrRetryProduce(p, e);
        throw e;
      });
      return;
    }
    const p = job.data as RenderPayload;
    log.info('render started', { jobId: p.jobId, videoId: p.videoId, correlationId: p.correlationId });
    await trackJob(db, p.jobId, p.ownerId, (ctx) => render(p, ctx)).catch(async (e: unknown) => {
      if (lastAttempt) {
        const v = await db.video.findUnique({
          where: { id: p.videoId },
          select: { scriptVersion: { select: { script: { select: { contentItemId: true } } } } },
        });
        if (v)
          await stopAuto(v.scriptVersion.script.contentItemId, `Rendering did not finish: ${failureText(e)}. Open the Video & review step to render again.`);
      }
      throw e;
    });
  },
  createRedis(cfg.REDIS_URL),
  cfg.VIDEO_WORKER_CONCURRENCY,
);
log.info('video worker ready', { concurrency: cfg.VIDEO_WORKER_CONCURRENCY, voice: voice?.name ?? 'none (silent narration)' });

/* ------------- Phase 14: maintenance (retention sweep, account deletion) ------------- */

const maintenance = createRedis(cfg.REDIS_URL);
createWorker(
  QUEUES.MAINTENANCE,
  async (job: Job) => {
    if (job.name === ASSET_SCAN_JOB) {
      const p = job.data as AssetScanPayload;
      if (p.schemaVersion !== 1 || typeof p.assetId !== 'string') throw new UnrecoverableError('Unsupported asset-scan payload');
      if (!scanner) throw new UnrecoverableError('MALWARE_SCAN is off on this worker but a scan was requested');
      const outcome = await runAssetScan(p.assetId, {
        store: prismaAssetScanStore(db),
        open: (key) => storage.getStream(key),
        deleteObject: (key) => storage.delete(key),
        scan: scanner,
        lastAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
      });
      log.info('asset scan', { correlationId: p.correlationId, assetId: p.assetId, outcome });
      return outcome;
    }
    if (job.name === ACCOUNT_DELETION_JOB) {
      const p = job.data as AccountDeletionPayload;
      if (p.schemaVersion !== 1 || typeof p.userId !== 'string') throw new Error('Unsupported account-deletion payload');
      const result = await runAccountDeletion(p.userId, {
        store: prismaAccountDeletionStore(db),
        deleteOwnerObjects: (id) => storage.deleteOwnerPrefix(id),
      });
      log.info('account deletion', { correlationId: p.correlationId, ...result });
      return result;
    }
    if (job.name !== RETENTION_JOB) return;
    const report = await runRetention(
      {
        enabled: cfg.RETENTION_ENABLED,
        unconfirmedUploadHours: cfg.RETENTION_UNCONFIRMED_UPLOAD_HOURS,
        unapprovedRenderDays: cfg.RETENTION_UNAPPROVED_RENDER_DAYS,
        tempDirHours: cfg.RETENTION_TEMP_DIR_HOURS,
        tempDir: cfg.TEMP_STORAGE_PATH,
        usageEventDays: cfg.RETENTION_USAGE_EVENT_DAYS,
      },
      { store: prismaRetentionStore(db), deleteObject: (key) => storage.delete(key), now: () => new Date() },
    );
    (report.errors.length ? log.warn : log.info)(report.dryRun ? 'retention dry run (set RETENTION_ENABLED=true to delete)' : 'retention sweep', { ...report });
    return report;
  },
  maintenance,
  1,
);
void scheduleRepeating(QUEUES.MAINTENANCE, 'retention-sweep', RETENTION_JOB, cfg.RETENTION_SWEEP_INTERVAL_HOURS * 3_600_000, maintenance)
  .then(() => log.info('retention sweep scheduled', { everyHours: cfg.RETENTION_SWEEP_INTERVAL_HOURS, enabled: cfg.RETENTION_ENABLED }))
  .catch((e: Error) => log.error('could not schedule retention sweep', { err: e.message }));
