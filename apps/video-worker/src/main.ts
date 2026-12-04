/**
 * Video worker — Phases 8 and 9.
 * Per scene: narration (ElevenLabs, reused if already generated), visuals
 * (user asset / AI image / template motion), then FFmpeg composition,
 * subtitles, technical validation, upload and checksum. Each render is an
 * immutable revision; temp files are always cleaned up.
 */
import './tracing';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyPronunciation, createStockImageProvider, createVoiceProvider, narrationKey, resolveVoiceSettings, type VoiceSettingsInput } from '@avs/ai-core';
import { loadConfig } from '@avs/config';
import { getPrisma, timed, trackJob, type JobContext } from '@avs/database';
import { createLogger } from '@avs/logger';
import {
  ACCOUNT_DELETION_JOB,
  ASSET_SCAN_JOB,
  UnrecoverableError,
  createRedis,
  createWorker,
  QUEUES,
  RETENTION_JOB,
  scheduleRepeating,
  type Job,
} from '@avs/queue';
import type { AccountDeletionPayload, AssetScanPayload, ImportAssetPayload, OutputSettings, RenderPayload } from '@avs/shared-types';
import { DownloadTooLargeError, safeFetch, ScanRefusedError, scanStream, UnsafeUrlError } from '@avs/net';
import { ObjectStorage, sha256, sniffMime } from '@avs/storage';
import { prismaAccountDeletionStore, runAccountDeletion } from './account-deletion';
import { prismaAssetScanStore, runAssetScan } from './asset-scan';
import { prismaRetentionStore, runRetention } from './retention';
import { importStockImage, prismaStockImportStore, STOCK_MAX_BYTES, StockImportError } from './stock-import';
import { buildVtt, probe, renderScenes, validateOutput, validateVtt, type SceneRenderInput } from '@avs/video-core';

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
/** Null when MALWARE_SCAN=off. */
const scanner =
  cfg.MALWARE_SCAN === 'clamav' ? (data: AsyncIterable<Uint8Array> | Uint8Array) => scanStream(data, { host: cfg.CLAMAV_HOST, port: cfg.CLAMAV_PORT }) : null;
// drawtext fonts per script: Noto Sans has no Devanagari and Noto Sans Devanagari has no Latin letters.
const FONTS = {
  latin: process.env.FONT_FILE ?? '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  devanagari: process.env.FONT_FILE_DEVANAGARI ?? '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf',
};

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
    db.project.findUniqueOrThrow({ where: { id: item.projectId }, select: { settings: true, name: true } }),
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

    for (const [i, s] of video.scenes.entries()) {
      await ctx.progress((60 * i) / video.scenes.length, `Preparing scene ${s.order}`);
      const input: SceneRenderInput = { order: s.order, durationSec: s.durationSec, onScreenText: s.onScreenText, transition: s.transition };
      if (i === 0 && output.titleCard !== false) {
        const title = (video.scriptVersion.content as unknown as { title?: string }).title;
        input.lowerThird = { title: project.name, subtitle: title ?? null };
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
        const prompt = narrationKey(lang, voiceSettings, spoken);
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
      }
      inputs.push(input);
    }

    // Subtitles (timed from scene durations), stored as their own asset.
    const vtt = buildVtt(video.scenes);
    const vttPath = join(work, 'subs.vtt');
    await writeFile(vttPath, vtt);

    await db.video.update({ where: { id: video.id }, data: { renderStatus: 'RENDERING' } });
    const outPath = await renderScenes(inputs, work, {
      ffmpeg: cfg.FFMPEG_PATH,
      output,
      fonts: FONTS,
      template: output.template,
      subtitlesPath: (output.captions ?? process.env.BURN_SUBTITLES === 'true') ? vttPath : undefined,
      onScene: (i) => ctx.progress(60 + (30 * i) / inputs.length, `Rendering scene ${i + 1}`),
    });

    await db.video.update({ where: { id: video.id }, data: { renderStatus: 'VALIDATING' } });
    const info = await probe(outPath, cfg.FFMPEG_PATH.replace(/ffmpeg$/, 'ffprobe'));
    const issues = [...validateOutput(info, output), ...validateVtt(vtt, info.durationSec)];

    const buf = await readFile(outPath);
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
    if (!issues.length) await db.contentItem.update({ where: { id: item.id }, data: { status: 'IN_REVIEW' } });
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
        const r = await importStockImage(p, {
          provider: stock,
          download: async (url) => (await safeFetch(url, { maxBytes: STOCK_MAX_BYTES, timeoutMs: 30_000, accept: 'image/*' })).body,
          keyFor: (o, pr, ext) => storage.keyFor(o, pr, ext),
          put: async (key, body, type) => {
            await storage.put(key, body, type);
          },
          // Scanned in memory before anything is stored.
          scan: scanner ?? undefined,
          store: stockStore,
          progress: (pct, msg) => ctx.progress(pct, msg),
        }).catch((e: unknown) => {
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
    const p = job.data as RenderPayload;
    log.info('render started', { jobId: p.jobId, videoId: p.videoId, correlationId: p.correlationId });
    await trackJob(db, p.jobId, p.ownerId, (ctx) => render(p, ctx));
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
