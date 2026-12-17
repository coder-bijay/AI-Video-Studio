import { createHash, randomInt } from 'node:crypto';
import { parseScriptContent } from '@uvs/ai-core';
import { type Asset, type Prisma, type PrismaClient, recordUsage } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import {
  InvalidPayloadError,
  type JobHandler,
  markTemporary,
  UnrecoverableError,
} from '@uvs/queue';

import { KIDS_IMAGE_STYLE, originalImagePrompt } from '@uvs/shared-types';
import { buildObjectKey } from '@uvs/storage';
import {
  type Alignment,
  applyPronunciations,
  buildCues,
  DEFAULT_VIDEO_OUTPUT,
  generationKey,
  type MediaAdapters,
  MediaProviderError,
  REFERENCE_SIDE,
  toVtt,
} from '@uvs/video-core';
import { mediaJobPayloadSchema } from '@uvs/validation';

/** The part of object storage the worker needs; tests pass an in-memory fake. */
export interface MediaStorage {
  put(key: string, body: Uint8Array, contentType: string): Promise<{ checksum: string }>;
  getBytes(key: string): Promise<Uint8Array>;
  /** Whether a file is still stored (null when gone). Without it, stored files are assumed kept. */
  head?(key: string): Promise<unknown>;
}

export interface MediaDeps {
  prisma: PrismaClient;
  storage: MediaStorage;
  adapters: MediaAdapters;
  logger: Logger;
  /** House look for generated pictures (IMAGE_STYLE). Unset: a generic 3D cartoon for kids' videos. */
  imageStyle?: string | undefined;
}

/** One seed per project: the same characters and look come back in every video of the project. */
const projectSeed = (projectId: string) =>
  createHash('sha256').update(projectId).digest().readUInt32BE(0) % 2_147_483_647;

export const MEDIA_ENTITY = 'script_version_media';

const licenseFor = (provider: string, model: string) =>
  provider === 'mock'
    ? 'Placeholder generated locally; replace before publishing'
    : provider === 'illustration'
      ? 'Original illustration drawn by this studio (no stock or third-party material); yours to use'
      : provider === 'openverse'
        ? 'Public domain (Openverse, CC0 or public domain mark); the credit is kept as a courtesy'
        : provider === 'espeak'
          ? 'Synthesized locally with espeak-ng (free to use)'
          : provider === 'cloudflare'
            ? `Original picture generated with FLUX (${model}, Apache 2.0) on Cloudflare Workers AI; free for commercial use`
            : provider === 'azure'
              ? "Generated with Azure AI Speech neural voices; use is subject to Microsoft's terms"
              : provider === 'gemini'
                ? "Generated with Google Gemini text-to-speech; use is subject to Google's terms"
                : `Generated with ${provider} (${model}); use is subject to the provider's terms`;

/**
 * video.media: narration per scene, one image per scene and a timed subtitle track for a script
 * version (P08-BE-02..06). Each successful asset is stored with its provenance and a generation
 * key, so a retry or a re-run reuses it instead of paying for it again.
 */
export function createMediaHandler({
  prisma,
  storage,
  adapters,
  logger,
  imageStyle,
}: MediaDeps): JobHandler {
  return async (job, _token, signal) => {
    const parsed = mediaJobPayloadSchema.safeParse(job.data);
    if (!parsed.success || !parsed.data.generationJobId)
      throw new InvalidPayloadError('Invalid video.media payload');
    const { ownerId, generationJobId, data } = parsed.data;

    const gj = await prisma.generationJob.findFirst({ where: { id: generationJobId, ownerId } });
    if (!gj || gj.status === 'CANCELLED' || gj.status === 'SUCCEEDED')
      return { skipped: gj?.status ?? 'missing' };
    const fail = async (error: string): Promise<never> => {
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: { status: 'FAILED', error, finishedAt: new Date() },
      });
      throw new UnrecoverableError(error);
    };

    const version = await prisma.scriptVersion.findFirst({
      where: { id: data.scriptVersionId, ownerId },
      include: { script: { include: { contentItem: true } } },
    });
    if (!version) return fail('The script version no longer exists');
    // Same rule as the API: media is only made for versions without blocking issues.
    if (!version.traceable)
      return fail('This script version has blocking issues; fix them before producing media');
    const content = parseScriptContent(version.content);
    if (!content.success) return fail('The script version could not be read');
    const scenes = content.data.scenes;
    const item = version.script.contentItem;

    await prisma.generationJob.update({
      where: { id: gj.id },
      data: {
        status: 'RUNNING',
        progress: 5,
        attempts: { increment: 1 },
        startedAt: gj.startedAt ?? new Date(),
        provider: [adapters.voice.provider, adapters.image.provider].join('+'),
        model: [adapters.voice.model, adapters.image.model].join('+'),
      },
    });

    const selected = await prisma.mediaSelection.findMany({
      where: { ownerId, scriptVersionId: version.id },
      include: { asset: true },
    });
    const selection = (i: number, role: 'VOICE' | 'VISUAL' | 'SUBTITLES') =>
      selected.find((s) => s.sceneIndex === i && s.role === role && s.asset.status === 'READY');
    const select = (sceneIndex: number, role: 'VOICE' | 'VISUAL' | 'SUBTITLES', assetId: string) =>
      prisma.mediaSelection.upsert({
        where: {
          scriptVersionId_sceneIndex_role: { scriptVersionId: version.id, sceneIndex, role },
        },
        create: { ownerId, scriptVersionId: version.id, sceneIndex, role, assetId },
        update: { assetId },
      });
    // An earlier asset with the same inputs, while its file is still stored (a storage switch,
    // e.g. bucket to database, leaves records whose files are gone: those are made again).
    const reusable = async (key: string) => {
      if (data.regenerate) return null;
      const asset = await prisma.asset.findFirst({
        where: { ownerId, generationKey: key, status: 'READY', deletedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      if (!asset || !storage.head) return asset;
      return (await storage.head(asset.storageKey).catch(() => null)) ? asset : null;
    };
    const store = async (
      bytes: Uint8Array,
      mimeType: string,
      extension: string,
      kind: 'AUDIO' | 'IMAGE' | 'SUBTITLE',
      fields: Omit<
        Prisma.AssetUncheckedCreateInput,
        | 'ownerId'
        | 'kind'
        | 'origin'
        | 'status'
        | 'storageKey'
        | 'mimeType'
        | 'sizeBytes'
        | 'checksum'
      >,
    ): Promise<Asset> => {
      const storageKey = buildObjectKey({
        ownerId,
        projectId: item.projectId,
        kind: kind.toLowerCase(),
        extension,
      });
      const { checksum } = await storage.put(storageKey, bytes, mimeType);
      return prisma.asset.create({
        data: {
          ...fields,
          ownerId,
          projectId: item.projectId,
          contentItemId: item.id,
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

    const include = data.include;
    const steps = scenes.length * (Number(include.voice) + Number(include.images)) + 1;
    let done = 0;
    let reused = 0;
    const tick = async () => {
      done++;
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: { progress: Math.min(95, 5 + Math.round((done / steps) * 90)) },
      });
    };

    const used = (
      kind: 'VOICE' | 'IMAGE',
      provider: string,
      model: string,
      quantity: number,
      unit: string,
    ) =>
      recordUsage(
        prisma,
        {
          ownerId,
          kind,
          provider,
          model,
          quantity,
          unit,
          projectId: item.projectId,
          contentItemId: item.id,
          generationJobId: gj.id,
        },
        (err) => {
          logger.warn({ err: (err as Error).message }, 'usage not recorded');
        },
      );
    // Generated pictures: others' characters and studio looks are removed from every prompt, and
    // the model is told to draw original designs. The in-house illustrations cannot follow references.
    const image = adapters.image;
    const generative = image.provider !== 'illustration';
    const kids = content.data.mode === 'KIDS_RHYME' || item.category === 'CHILDRENS_EDUCATION';
    const style = imageStyle ?? (kids ? KIDS_IMAGE_STYLE : null);
    const seed = data.regenerate ? randomInt(2_147_483_647) : projectSeed(item.projectId);
    // Characters stay the same across scenes and videos: each character's reference picture is
    // kept in the project's own library (the owner's storage, private to them) and passed with
    // every scene. The first design is kept for good; delete it in the library for a new one.
    const cast = generative ? content.data.characters.slice(0, image.maxReferences ?? 0) : [];
    const castNote = cast.length
      ? `Characters, whenever they appear, look exactly like the reference images: ${cast
          .map((c, n) => `image ${String(n)} is ${c.name}`)
          .join(', ')}. `
      : '';
    const characterKey = (name: string) =>
      generationKey({
        kind: 'character',
        projectId: item.projectId,
        name: name.trim().toLowerCase(),
      });
    const character = async (c: { name: string; description: string }) => {
      const key = characterKey(c.name);
      const kept = await prisma.asset.findFirst({
        where: {
          ownerId,
          projectId: item.projectId,
          generationKey: key,
          status: 'READY',
          deletedAt: null,
        },
        orderBy: { createdAt: 'asc' },
      });
      if (kept) return { image: await storage.getBytes(kept.storageKey), mimeType: kept.mimeType };
      const prompt = originalImagePrompt(
        `character reference of ${c.name}: ${c.description}; full body, front view, ` +
          'standing alone on a plain white background',
        style,
      );
      const r = await image.generate(
        { prompt, width: REFERENCE_SIDE, height: REFERENCE_SIDE, seed },
        signal,
      );
      await used('IMAGE', image.provider, image.model, 1, 'images');
      await store(r.image, r.mimeType, r.extension, 'IMAGE', {
        title: `Character · ${c.name}`,
        tags: ['character', c.name.toLowerCase()],
        width: r.width,
        height: r.height,
        provider: image.provider,
        model: image.model,
        prompt,
        license: licenseFor(image.provider, image.model),
        generationKey: key,
        metadata: { character: { name: c.name, description: c.description }, seed },
      });
      return { image: r.image, mimeType: r.mimeType };
    };
    let refs: Promise<{ image: Uint8Array; mimeType: string }[]> | null = null;
    const references = () =>
      (refs ??= Promise.all(cast.map(character)).catch((err: unknown) => {
        // Without references the scenes are still drawn from the same descriptions and seed.
        logger.warn({ err: (err as Error).message }, 'character references not made');
        return [];
      }));
    // Drawn pictures cannot follow references: they read the characters' descriptions instead,
    // so "Ginger Cat: a fluffy ginger cat" is drawn ginger in every scene.
    const look = generative
      ? undefined
      : content.data.characters.map((c) => `${c.name}: ${c.description}`).join('. ') || undefined;
    const timings: { duration: number; alignment: Alignment | null }[] = [];
    try {
      for (const [i, scene] of scenes.entries()) {
        if (signal?.aborted) throw new Error('Job cancelled');
        const label = `${content.data.title} · scene ${String(i + 1)}`;

        if (include.voice) {
          const voice = adapters.voice;
          const spoken = applyPronunciations(scene.narration, data.pronunciations);
          const key = generationKey({
            kind: 'voice',
            provider: voice.provider,
            model: voice.model,
            voiceId: data.voiceId,
            speed: data.speed,
            language: version.language,
            spoken,
          });
          let asset = await reusable(key);
          if (asset) reused++;
          else {
            const r = await voice.synthesize(
              {
                text: spoken,
                voiceId: data.voiceId,
                language: version.language,
                speed: data.speed,
              },
              signal,
            );
            const spokeBy = r.provider ?? voice.provider;
            const spokeModel = r.model ?? voice.model;
            await used('VOICE', spokeBy, spokeModel, spoken.length, 'characters');
            asset = await store(r.audio, r.mimeType, r.extension, 'AUDIO', {
              title: `Narration · ${label}`,
              tags: ['narration', version.language],
              durationSec: r.durationSec,
              language: version.language,
              provider: spokeBy,
              model: spokeModel,
              prompt: scene.narration,
              voiceId: r.voiceId ?? data.voiceId,
              license: licenseFor(spokeBy, spokeModel),
              generationKey: key,
              metadata: {
                spokenText: spoken,
                alignment: r.alignment as unknown as Prisma.InputJsonValue,
                speed: data.speed,
                scriptVersionId: version.id,
                sceneIndex: i,
              },
            });
          }
          await select(i, 'VOICE', asset.id);
          const meta = asset.metadata as { alignment?: Alignment | null };
          timings[i] = {
            duration: asset.durationSec ?? scene.durationSec,
            alignment: meta.alignment ?? null,
          };
          await tick();
        }

        if (include.images) {
          // A visual the user picked by hand is kept unless they ask to regenerate.
          const current = selection(i, 'VISUAL');
          if (current && !data.regenerate && current.asset.origin === 'UPLOADED') {
            await tick();
            continue;
          }
          // The user's own image or clip for this scene (Phase 15), if it is still theirs and ready.
          // It replaces a picture generated earlier; a visual picked by hand was kept above.
          const own = scene.assetId
            ? await prisma.asset.findFirst({
                where: {
                  id: scene.assetId,
                  ownerId,
                  status: 'READY',
                  deletedAt: null,
                  kind: { in: ['IMAGE', 'VIDEO'] },
                },
              })
            : null;
          if (own) {
            if (current?.assetId !== own.id) await select(i, 'VISUAL', own.id);
            await tick();
            continue;
          }
          const prompt = generative
            ? castNote + originalImagePrompt(scene.visualPrompt, style)
            : scene.visualPrompt;
          const key = generationKey({
            kind: 'image',
            provider: image.provider,
            model: image.model,
            prompt,
            width: DEFAULT_VIDEO_OUTPUT.width,
            height: DEFAULT_VIDEO_OUTPUT.height,
            ...(cast.length ? { cast, seed } : {}),
            // Drawn pictures take their colours from the characters and the project's seed.
            ...(generative ? {} : { look: look ?? null, seed, layout: 2 }),
          });
          let asset = await reusable(key);
          if (asset) reused++;
          else {
            const r = await image.generate(
              {
                prompt,
                width: DEFAULT_VIDEO_OUTPUT.width,
                height: DEFAULT_VIDEO_OUTPUT.height,
                seed,
                look,
                references: cast.length ? await references() : undefined,
              },
              signal,
            );
            await used('IMAGE', image.provider, image.model, 1, 'images');
            asset = await store(r.image, r.mimeType, r.extension, 'IMAGE', {
              title: `Visual · ${label}`,
              tags: ['scene', item.category.toLowerCase().replace(/_/g, ' ')],
              width: r.width,
              height: r.height,
              provider: image.provider,
              model: image.model,
              prompt,
              license: licenseFor(image.provider, image.model),
              attribution: r.attribution ?? null,
              sourceUrl: r.sourceUrl ?? null,
              generationKey: key,
              metadata: {
                motionPrompt: scene.motionPrompt,
                ...(generative ? { seed, characters: cast.map((c) => c.name) } : {}),
                scriptVersionId: version.id,
                sceneIndex: i,
              },
            });
          }
          await select(i, 'VISUAL', asset.id);
          await tick();
        }
      }

      if (include.subtitles) {
        // Without narration in this run, use the voice already selected, else the scene timing.
        for (const [i, scene] of scenes.entries()) {
          if (timings[i]) continue;
          const v = selection(i, 'VOICE');
          const meta = (v?.asset.metadata ?? {}) as { alignment?: Alignment | null };
          timings[i] = {
            duration: v?.asset.durationSec ?? scene.durationSec,
            alignment: v ? (meta.alignment ?? null) : null,
          };
        }
        let start = 0;
        const cues = buildCues(
          scenes.map((scene, i) => {
            const t = timings[i] ?? { duration: scene.durationSec, alignment: null };
            // Narration shorter than the scene is followed by a pause; the scene still lasts its full time.
            const seg = {
              start,
              duration: t.duration,
              text: scene.narration,
              alignment: t.alignment,
            };
            start += Math.max(t.duration, scene.durationSec);
            return seg;
          }),
        );
        const vtt = toVtt(cues);
        const asset = await store(new TextEncoder().encode(vtt), 'text/vtt', 'vtt', 'SUBTITLE', {
          title: `Subtitles · ${content.data.title} (${version.language})`,
          tags: ['subtitles', version.language],
          durationSec: start,
          language: version.language,
          provider: 'uvs',
          model: 'subtitles-1',
          license: 'Derived from the script',
          metadata: {
            cues: cues.length,
            scriptVersionId: version.id,
            timedBy: include.voice ? 'voice' : 'script',
          },
        });
        await select(-1, 'SUBTITLES', asset.id);
      }
    } catch (err) {
      if (err instanceof MediaProviderError && !err.retryable) return fail(err.message);
      // Retryable: BullMQ tries again; finished assets are reused by their generation key.
      const message = err instanceof MediaProviderError ? err.message : 'Media generation failed';
      const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: last
          ? {
              status: 'FAILED',
              // A provider that stayed busy through every try: autopilot tries again later.
              error: err instanceof MediaProviderError ? markTemporary(message) : message,
              finishedAt: new Date(),
            }
          : { error: message },
      });
      logger.warn({ err, generationJobId: gj.id, last }, 'media generation step failed');
      throw err instanceof MediaProviderError ? new Error(message) : err;
    }

    // A job cancelled while it ran stays cancelled (the files made so far are kept for reuse).
    await prisma.generationJob.updateMany({
      where: { id: gj.id, status: { not: 'CANCELLED' } },
      data: { status: 'SUCCEEDED', progress: 100, error: null, finishedAt: new Date() },
    });
    logger.info({ generationJobId: gj.id, scenes: scenes.length, reused }, 'media generated');
    return { scenes: scenes.length, reused };
  };
}
