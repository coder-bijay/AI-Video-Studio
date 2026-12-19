import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import type { Job } from '@uvs/queue';
import { sha256 } from '@uvs/storage';
import {
  FfmpegMockMotionAdapter,
  MediaProviderError,
  ffmpeg,
  type MediaAdapters,
  MockImageAdapter,
  MockVoiceAdapter,
  probe,
} from '@uvs/video-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage, resetDb } from '../test-utils.js';
import {
  closeOpenVideo,
  createRenderHandler,
  echoesNarration,
  lyricLines,
  songSections,
} from './render.js';

const hasEspeak = (() => {
  try {
    execFileSync('espeak-ng', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const logger = createLogger({ service: 'test', level: 'silent' });
let prisma: PrismaClient;
let tempDir: string;

const scene = (
  kind: string,
  narration: string,
  transition: string,
  motionPrompt = 'slow zoom in',
) => ({
  kind,
  narration,
  onScreenText: narration.split(' ').slice(0, 3).join(' '),
  visualPrompt: `scene: ${narration}`,
  motionPrompt,
  transition,
  durationSec: 1,
  factual: false,
  claimIds: [],
});

async function seed(
  storage: MemoryStorage,
  modes: ('TEMPLATE' | 'AI_ANIMATION')[],
  /** Phase 15 fields; left out, the script is stored as before Phase 15. */
  extra: {
    music?: { mood: string; bpm: number };
    sfx?: string[];
    shades?: string[];
    mode?: string;
    song?: boolean;
  } | null = null,
) {
  const user = await prisma.user.create({
    data: { email: `u${String(Date.now())}@x.test`, passwordHash: 'x', displayName: 'U' },
  });
  const project = await prisma.project.create({
    data: { ownerId: user.id, name: 'P', category: 'ANIMALS_NATURE' },
  });
  const item = await prisma.contentItem.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      title: 'Cats',
      category: 'ANIMALS_NATURE',
      contentType: 'FICTIONAL',
    },
  });
  const scenes = [
    scene('HOOK', 'Cats purr.', 'CUT'),
    scene('POINT', 'They purr when happy.', 'FADE', 'pan to the left'),
  ]
    .slice(0, modes.length)
    .map((s, i) =>
      extra
        ? {
            ...s,
            speaker: null,
            assetId: null,
            sfx: extra.sfx?.[i] ?? null,
            shade: extra.shades?.[i] ?? null,
          }
        : s,
    );
  const script = await prisma.script.create({
    data: { ownerId: user.id, contentItemId: item.id, language: 'en', latestVersion: 1 },
  });
  const version = await prisma.scriptVersion.create({
    data: {
      ownerId: user.id,
      scriptId: script.id,
      version: 1,
      language: 'en',
      origin: 'GENERATED',
      content: {
        language: 'en',
        title: 'Why cats purr',
        hook: 'h',
        intro: 'i',
        keyPoints: ['k'],
        scenes,
        cta: 'c',
        ending: 'e',
        metadata: { title: 't', description: 'd', caption: 'c', hashtags: [], thumbnailText: 't' },
        ...(extra
          ? {
              mode: extra.mode ?? 'IDEA',
              music: extra.music ?? { mood: 'NONE', bpm: 100 },
              characters: [],
              suggestions: [],
            }
          : {}),
      },
      contentHash: 'h',
      claimIds: [],
      issues: [],
      notes: [],
      durationSec: 2,
    },
  });
  const voice = new MockVoiceAdapter();
  const image = new MockImageAdapter();
  const asset = async (
    kind: 'AUDIO' | 'IMAGE',
    bytes: Uint8Array,
    mimeType: string,
    durationSec?: number,
    metadata = {},
  ) => {
    const storageKey = `owners/${user.id}/projects/${project.id}/${kind.toLowerCase()}/${String(Math.random())}`;
    await storage.put(storageKey, bytes, mimeType);
    return prisma.asset.create({
      data: {
        ownerId: user.id,
        projectId: project.id,
        kind,
        origin: 'GENERATED',
        status: 'READY',
        storageKey,
        mimeType,
        sizeBytes: bytes.byteLength,
        checksum: sha256(bytes),
        title: kind,
        license: 'test',
        durationSec: durationSec ?? null,
        metadata,
      },
    });
  };
  const video = await prisma.video.create({
    data: {
      ownerId: user.id,
      contentItemId: item.id,
      scriptVersionId: version.id,
      revision: 1,
      language: 'en',
      mode: modes.includes('AI_ANIMATION')
        ? modes.includes('TEMPLATE')
          ? 'HYBRID'
          : 'AI_ANIMATION'
        : 'TEMPLATE',
      settings: {
        width: 180,
        height: 320,
        fps: 30,
        burnSubtitles: true,
        showTitle: true,
        ...(extra?.song ? { song: true } : {}),
      },
    },
  });
  for (const [i, s] of scenes.entries()) {
    const v = await voice.synthesize({
      text: s.narration,
      voiceId: 'v',
      language: 'en',
      speed: 1.6,
    });
    const img = await image.generate({ prompt: s.visualPrompt, width: 180, height: 320 });
    const va = await asset('AUDIO', v.audio, v.mimeType, v.durationSec, { alignment: v.alignment });
    const ia = await asset('IMAGE', img.image, img.mimeType);
    await prisma.videoScene.create({
      data: {
        videoId: video.id,
        index: i,
        mode: modes[i] ?? 'TEMPLATE',
        kind: s.kind,
        transition: s.transition,
        onScreenText: s.onScreenText,
        narration: s.narration,
        motionPrompt: s.motionPrompt,
        plannedSec: s.durationSec,
        visualAssetId: ia.id,
        voiceAssetId: va.id,
      },
    });
  }
  const newJob = () =>
    prisma.generationJob.create({
      data: {
        ownerId: user.id,
        type: 'video.render',
        entityType: 'video',
        entityId: video.id,
        correlationId: 'c',
      },
    });
  const gj = await newJob();
  const payload = (generationJobId: string) => ({
    schemaVersion: 1,
    correlationId: 'c',
    ownerId: user.id,
    entityId: video.id,
    generationJobId,
    data: { videoId: video.id },
  });
  return { user, item, video, gj, newJob, payload };
}

const fakeJob = (data: unknown, attemptsMade = 0) =>
  ({
    data,
    attemptsMade,
    opts: { attempts: 2 },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;
const adapters = (motion = false): MediaAdapters => ({
  voice: new MockVoiceAdapter(),
  image: new MockImageAdapter(),
  motion: motion ? new FfmpegMockMotionAdapter() : null,
});

describe('on-screen text', () => {
  it('drops lines that only repeat the subtitled narration', () => {
    expect(
      echoesNarration(
        'Pip wakes up with the morning sun,…',
        'Pip wakes up with the morning sun, it is fun!',
      ),
    ).toBe(true);
    expect(echoesNarration('Step 1: Neck rolls', 'Step 1: Neck rolls')).toBe(true);
    expect(echoesNarration('from $8,999 (Dec 2026)', 'Price: from $8,999 (Dec 2026).')).toBe(false);
    expect(echoesNarration('25–150 Hz', 'Cats purr at 25 to 150 hertz.')).toBe(false);
    expect(echoesNarration('', 'Anything')).toBe(false);
  });
});

describe('song mode lyrics', () => {
  it('sings each line of a scene: its own line breaks, else one per sentence', () => {
    expect(lyricLines('Meow meow, little cat,\nWhere is your hat?')).toEqual([
      'Meow meow, little cat,',
      'Where is your hat?',
    ]);
    expect(lyricLines('बिरालो आयो। म्याउँ म्याउँ गर्यो!')).toEqual(['बिरालो आयो।', 'म्याउँ म्याउँ गर्यो!']);
    expect(lyricLines('  ')).toEqual([]);
  });

  it('makes one section per scene, with an intro and music for scenes with no words', () => {
    const s = songSections([
      { narration: 'Cats purr.', onScreenText: 'Purr!' },
      { narration: '', onScreenText: '' },
    ]);
    expect(s).toEqual([
      {
        id: 'scene-1',
        title: 'Purr!',
        heading: null,
        kind: 'SUNG',
        lines: ['Cats purr.'],
        leadInBars: 2,
      },
      { id: 'scene-2', title: 'Part 2', heading: null, kind: 'SUNG', lines: [], leadInBars: 2 },
    ]);
  });
});

describe('video.render handler (P09-WK-01..07)', () => {
  beforeAll(async () => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
    tempDir = await mkdtemp(join(tmpdir(), 'uvs-render-handler-'));
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await rm(tempDir, { recursive: true, force: true });
  });
  beforeEach(() => resetDb(prisma));

  it('renders a template-motion video that passes every check (AC-09.1, AC-09.3)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['TEMPLATE', 'TEMPLATE']);
    await createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );

    const v = await prisma.video.findUniqueOrThrow({
      where: { id: s.video.id },
      include: {
        outputAsset: true,
        posterAsset: true,
        thumbnailAsset: true,
        subtitleAsset: true,
        scenes: { orderBy: { index: 'asc' } },
      },
    });
    expect(v.status).toBe('READY');
    expect((v.validation as { passed: boolean }).passed).toBe(true);
    const mp4 = storage.objects.get(v.outputAsset?.storageKey ?? '');
    expect(mp4?.contentType).toBe('video/mp4');
    expect(v.checksum).toBe(sha256(mp4?.body ?? new Uint8Array()));
    expect(v.sizeBytes).toBe(mp4?.body.byteLength);
    expect(v.posterAsset?.mimeType).toBe('image/jpeg');
    // A designed thumbnail next to the plain poster (P24-06).
    expect(v.thumbnailAsset).toMatchObject({ mimeType: 'image/jpeg', tags: ['thumbnail'] });
    expect(
      storage.objects.get(v.thumbnailAsset?.storageKey ?? '')?.body.byteLength,
    ).toBeGreaterThan(1000);
    const vtt = new TextDecoder().decode(
      storage.objects.get(v.subtitleAsset?.storageKey ?? '')?.body,
    );
    expect(vtt).toContain('They purr when happy.');
    // Scene 2 starts inside scene 1 by the fade's length.
    expect((v.scenes[1]?.startSec ?? 0) + 0.5).toBeCloseTo(v.scenes[0]?.durationSec ?? 0, 2);
    // The stored file really is what the checks say.
    const file = join(tempDir, 'check.mp4');
    await writeFile(file, mp4?.body ?? new Uint8Array());
    const p = await probe(file);
    expect(p.streams.map((x) => x.codec_name).sort()).toEqual(['aac', 'h264']);
    expect(Number(p.format.duration)).toBeCloseTo(v.durationSec ?? 0, 1);

    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'SUCCEEDED',
    );
    // Ready to review (Phase 10).
    expect((await prisma.contentItem.findUniqueOrThrow({ where: { id: s.item.id } })).status).toBe(
      'IN_REVIEW',
    );
    expect(existsSync(join(tempDir, 'videos', s.video.id))).toBe(false); // temp files cleaned (P09-WK-07)
  }, 60_000);

  it.runIf(hasEspeak)(
    'sings a kids rhyme on the beat with karaoke lyrics when song mode is on (Phase 25)',
    async () => {
      const storage = new MemoryStorage();
      const s = await seed(storage, ['TEMPLATE', 'TEMPLATE'], {
        mode: 'KIDS_RHYME',
        music: { mood: 'NURSERY', bpm: 110 },
        song: true,
      });
      await createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir })(
        fakeJob(s.payload(s.gj.id)),
        undefined,
      );
      const v = await prisma.video.findUniqueOrThrow({
        where: { id: s.video.id },
        include: { subtitleAsset: true, scenes: { orderBy: { index: 'asc' } } },
      });
      expect(v.status).toBe('READY');
      expect((v.validation as { passed: boolean }).passed).toBe(true);
      // Scenes follow the song: the first has a two-bar intro at 110 bpm (about 4.4 s).
      expect(v.scenes[0]?.durationSec ?? 0).toBeGreaterThan(4);
      expect(v.scenes[1]?.startSec).toBeCloseTo(v.scenes[0]?.durationSec ?? 0, 2);
      const vtt = new TextDecoder().decode(
        storage.objects.get(v.subtitleAsset?.storageKey ?? '')?.body,
      );
      expect(vtt).toContain('They purr when happy.');
    },
    180_000,
  );

  it('renders extra formats of the same revision, each with its own checked file (Phase 22)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['TEMPLATE', 'TEMPLATE']);
    await prisma.video.update({
      where: { id: s.video.id },
      data: {
        settings: {
          preset: 'portrait-test',
          width: 180,
          height: 320,
          fps: 30,
          burnSubtitles: true,
          showTitle: true,
          extraOutputs: [
            { preset: 'landscape-test', width: 320, height: 180 },
            { preset: 'square-test', width: 240, height: 240 },
          ],
        },
      },
    });
    await createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );

    const v = await prisma.video.findUniqueOrThrow({
      where: { id: s.video.id },
      include: {
        outputAsset: true,
        formats: { include: { outputAsset: true, posterAsset: true } },
      },
    });
    expect(v.status).toBe('READY');
    expect(v.formats.map((f) => f.preset).sort()).toEqual(['landscape-test', 'square-test']);
    const checksums = new Set([v.checksum]);
    for (const f of v.formats) {
      const mp4 = storage.objects.get(f.outputAsset.storageKey);
      // Each file is its own, checksummed and checked at its own size, same length as the main one.
      expect(f.checksum).toBe(sha256(mp4?.body ?? new Uint8Array()));
      expect(f.sizeBytes).toBe(mp4?.body.byteLength);
      expect((f.validation as { passed: boolean }).passed).toBe(true);
      expect(f.durationSec).toBeCloseTo(v.durationSec ?? 0, 3);
      expect(f.posterAsset?.mimeType).toBe('image/jpeg');
      const file = join(tempDir, `check-${f.preset}.mp4`);
      await writeFile(file, mp4?.body ?? new Uint8Array());
      const video = (await probe(file)).streams.find((x) => x.codec_type === 'video');
      expect([video?.width, video?.height]).toEqual([f.width, f.height]);
      checksums.add(f.checksum);
    }
    expect(checksums.size).toBe(3);
    expect(existsSync(join(tempDir, 'videos', s.video.id))).toBe(false);
  }, 90_000);

  it('lays original music, sound effects and colour shades from the script (Phase 15)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['TEMPLATE', 'TEMPLATE'], {
      music: { mood: 'UPBEAT', bpm: 120 },
      sfx: ['WHOOSH', 'CHIME'],
      shades: ['WARM', 'VIGNETTE'],
    });
    await createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );
    const v = await prisma.video.findUniqueOrThrow({
      where: { id: s.video.id },
      include: { outputAsset: true },
    });
    expect(v.error).toBeNull();
    expect(v.status).toBe('READY');
    expect((v.validation as { passed: boolean }).passed).toBe(true);
    // Music fills the gaps: the soundtrack is never silent, unlike narration alone.
    const file = join(tempDir, 'music.mp4');
    await writeFile(
      file,
      storage.objects.get(v.outputAsset?.storageKey ?? '')?.body ?? new Uint8Array(),
    );
    const log = join(tempDir, 'silence.txt');
    await ffmpeg([
      '-i',
      file,
      '-af',
      `silencedetect=n=-50dB:d=0.3,ametadata=mode=print:file=${log}`,
      '-f',
      'null',
      '-',
    ]);
    // The music fades out over the last moments, so silence may begin right before the end;
    // anywhere earlier means the soundtrack has a gap.
    const durationSec = Number((await probe(file)).format.duration);
    const starts = [...(await readFile(log, 'utf8')).matchAll(/silence_start=([\d.]+)/g)].map((m) =>
      Number(m[1]),
    );
    expect(starts.filter((t) => t < durationSec - 0.6)).toEqual([]);
  }, 60_000);

  it("adds a text or logo watermark, and refuses a logo that is not the owner's (Phase 23)", async () => {
    const storage = new MemoryStorage();
    const base = { width: 180, height: 320, fps: 30, burnSubtitles: true, showTitle: true };
    const render = async (watermark: Record<string, string>) => {
      const s = await seed(storage, ['TEMPLATE']);
      await prisma.video.update({
        where: { id: s.video.id },
        data: { settings: { ...base, watermark } },
      });
      await createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir })(
        fakeJob(s.payload(s.gj.id)),
        undefined,
      ).catch(() => undefined);
      return { s, v: await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } }) };
    };
    const text = await render({ kind: 'TEXT', text: '@cats', position: 'BOTTOM_LEFT' });
    expect(text.v.status).toBe('READY');

    // A logo from another owner's library is never drawn.
    const other = await seed(storage, ['TEMPLATE']);
    const img = await new MockImageAdapter().generate({ prompt: 'logo', width: 64, height: 32 });
    const key = `owners/${other.user.id}/logo`;
    await storage.put(key, img.image, img.mimeType);
    const foreign = await prisma.asset.create({
      data: {
        ownerId: other.user.id,
        kind: 'IMAGE',
        origin: 'UPLOADED',
        status: 'READY',
        storageKey: key,
        mimeType: img.mimeType,
        sizeBytes: img.image.byteLength,
        checksum: sha256(img.image),
        title: 'logo',
        license: 'own',
        metadata: {},
      },
    });
    const refused = await render({ kind: 'LOGO', assetId: foreign.id, position: 'BOTTOM_RIGHT' });
    expect(refused.v.status).toBe('FAILED');
    expect(refused.v.error).toContain('watermark logo');

    // The owner's own logo is drawn: hand the same image to the next video's owner.
    const s = await seed(storage, ['TEMPLATE']);
    const own = await prisma.asset.update({
      where: { id: foreign.id },
      data: { ownerId: s.user.id },
    });
    await prisma.video.update({
      where: { id: s.video.id },
      data: {
        settings: {
          ...base,
          watermark: { kind: 'LOGO', assetId: own.id, position: 'BOTTOM_RIGHT' },
        },
      },
    });
    await createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );
    const v = await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } });
    expect(v.error).toBeNull();
    expect(v.status).toBe('READY');
  }, 90_000);

  it('renders with the project brand kit, and with a malformed one as the plain look (P24-08)', async () => {
    const storage = new MemoryStorage();
    const base = { width: 180, height: 320, fps: 30, burnSubtitles: true, showTitle: true };
    for (const brand of [
      { accentColor: '#00C2FF', captionStyle: 'BOX', endCard: 'Follow for more' },
      { accentColor: 'not a colour', captionStyle: 'WAVY', endCard: 7 },
    ]) {
      const s = await seed(storage, ['TEMPLATE']);
      await prisma.video.update({
        where: { id: s.video.id },
        data: { settings: { ...base, brand } },
      });
      await createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir })(
        fakeJob(s.payload(s.gj.id)),
        undefined,
      );
      const v = await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } });
      expect(v.error).toBeNull();
      expect(v.status).toBe('READY');
      expect(v.thumbnailAssetId).not.toBeNull();
    }
  }, 90_000);

  it('animates AI scenes in hybrid mode and reuses the clip next time (AC-09.2)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['AI_ANIMATION', 'TEMPLATE']);
    const a = adapters(true);
    const animate = vi.spyOn(a.motion as FfmpegMockMotionAdapter, 'animate');
    await createRenderHandler({ prisma, storage, adapters: a, logger, tempDir })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );
    const scenes = await prisma.videoScene.findMany({
      where: { videoId: s.video.id },
      orderBy: { index: 'asc' },
    });
    expect(scenes[0]?.clipAssetId).toBeTruthy();
    expect(scenes[1]?.clipAssetId).toBeNull();
    const clip = await prisma.asset.findUniqueOrThrow({
      where: { id: scenes[0]?.clipAssetId ?? '' },
    });
    expect([clip.kind, clip.provider, clip.prompt]).toEqual(['VIDEO', 'mock', 'slow zoom in']);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } })).status).toBe(
      'READY',
    );
    expect(animate).toHaveBeenCalledTimes(1);

    // A new revision of the same scenes reuses the animated clip.
    const v2 = await prisma.video.create({
      data: {
        ownerId: s.video.ownerId,
        contentItemId: s.video.contentItemId,
        scriptVersionId: s.video.scriptVersionId,
        revision: 2,
        language: 'en',
        mode: s.video.mode,
        settings: s.video.settings as object,
      },
    });
    for (const sc of scenes)
      await prisma.videoScene.create({
        data: {
          ...sc,
          id: undefined,
          videoId: v2.id,
          clipAssetId: null,
          startSec: null,
          durationSec: null,
        },
      });
    const gj2 = await s.newJob();
    await createRenderHandler({ prisma, storage, adapters: a, logger, tempDir })(
      fakeJob({ ...s.payload(gj2.id), data: { videoId: v2.id } }),
      undefined,
    );
    expect(animate).toHaveBeenCalledTimes(1);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: v2.id } })).status).toBe('READY');
    // One animation (the reused clip is free) and two renders, all attributed to their jobs.
    const usage = await prisma.usageEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(usage.map((u) => u.kind)).toEqual(['MOTION', 'RENDER', 'RENDER']);
    expect(usage[2]?.generationJobId).toBe(gj2.id);
    expect(
      usage.every((u) => u.unit === 'seconds' && u.contentItemId === s.video.contentItemId),
    ).toBe(true);
  }, 90_000);

  it('closes a render cancelled before it starts, so the item can be rendered again (QA audit)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['TEMPLATE']);
    await prisma.video.update({ where: { id: s.video.id }, data: { status: 'QUEUED' } });
    await prisma.generationJob.update({ where: { id: s.gj.id }, data: { status: 'CANCELLED' } });
    const out = await createRenderHandler({
      prisma,
      storage,
      adapters: adapters(),
      logger,
      tempDir,
    })(fakeJob(s.payload(s.gj.id)), undefined);
    expect(out).toEqual({ skipped: 'CANCELLED' });
    const v = await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } });
    expect([v.status, v.error]).toEqual(['FAILED', 'Cancelled']);
    const j = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect(j.status).toBe('CANCELLED');
  });

  it('keeps nothing from a render cancelled while it runs, and never reports it finished (QA audit)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['TEMPLATE', 'TEMPLATE']);
    // The person presses Cancel once the scenes are being rendered (the first media file is read).
    const read = storage.getBytes.bind(storage);
    storage.getBytes = async (key: string) => {
      await prisma.generationJob.update({ where: { id: s.gj.id }, data: { status: 'CANCELLED' } });
      return read(key);
    };
    const job = fakeJob(s.payload(s.gj.id));
    await createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir })(
      job,
      undefined,
    );
    const v = await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } });
    expect([v.status, v.error, v.outputAssetId]).toEqual(['FAILED', 'Cancelled', null]);
    const j = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect(j.status).toBe('CANCELLED');
    expect(existsSync(join(tempDir, 'videos', s.video.id))).toBe(false);
  });

  it('closes the video of a render whose job died, so it does not stay "rendering" (QA review)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['TEMPLATE']);
    await prisma.video.update({ where: { id: s.video.id }, data: { status: 'RENDERING' } });
    await prisma.contentItem.update({
      where: { id: s.video.contentItemId },
      data: { status: 'PRODUCING' },
    });
    await closeOpenVideo(prisma, s.video.ownerId, s.video.id, 'set aside');
    const v = await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } });
    expect([v.status, v.error]).toEqual(['FAILED', 'set aside']);
    const item = await prisma.contentItem.findUniqueOrThrow({
      where: { id: s.video.contentItemId },
    });
    expect(item.status).toBe('DRAFT');
    // A finished video is never touched.
    await prisma.video.update({
      where: { id: s.video.id },
      data: { status: 'READY', error: null },
    });
    await closeOpenVideo(prisma, s.video.ownerId, s.video.id, 'set aside');
    expect((await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } })).status).toBe(
      'READY',
    );
  });

  it('uses template motion for a scene the video model cannot animate, and says so (QA: Hybrid FAILED)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['AI_ANIMATION', 'TEMPLATE']);
    const a = adapters(true);
    const animate = vi
      .spyOn(a.motion as FfmpegMockMotionAdapter, 'animate')
      .mockRejectedValue(
        new MediaProviderError(
          'Google video generation is busy or its allowance is used up; try again later',
          true,
        ),
      );
    await createRenderHandler({ prisma, storage, adapters: a, logger, tempDir })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );
    const v = await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } });
    expect(v.status).toBe('READY');
    expect((v.validation as { passed: boolean; notes?: string[] }).notes).toEqual([
      'Scene 1: Google video generation is busy or its allowance is used up; try again later. Template motion was used instead.',
    ]);
    expect(animate).toHaveBeenCalledTimes(1);
    const scenes = await prisma.videoScene.findMany({ where: { videoId: s.video.id } });
    expect(scenes.every((x) => x.clipAssetId === null)).toBe(true);
    expect(scenes.map((x) => x.mode).sort()).toEqual(['TEMPLATE', 'TEMPLATE']);
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'SUCCEEDED',
    );
  }, 90_000);

  it('starts an uploaded clip at its best part, or where the person chose', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['TEMPLATE', 'TEMPLATE']);
    // Six black seconds, then six filmed ones.
    const file = join(tempDir, 'upload.mp4');
    await ffmpeg([
      ...['-f', 'lavfi', '-i', 'color=black:s=180x320:d=6:r=25'],
      ...['-f', 'lavfi', '-i', 'testsrc2=s=180x320:d=6:r=25'],
      ...['-filter_complex', '[0][1]concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', file],
    ]);
    const key = `owners/${s.user.id}/video/upload.mp4`;
    await storage.put(key, await readFile(file), 'video/mp4');
    const clip = await prisma.asset.create({
      data: {
        ownerId: s.user.id,
        kind: 'VIDEO',
        origin: 'UPLOADED',
        status: 'READY',
        storageKey: key,
        mimeType: 'video/mp4',
        title: 'My clip',
        license: 'own',
      },
    });
    await prisma.videoScene.updateMany({
      where: { videoId: s.video.id },
      data: { visualAssetId: clip.id },
    });
    // The second scene is set to start in the black part.
    const version = await prisma.scriptVersion.findFirstOrThrow({
      where: { ownerId: s.user.id },
    });
    const content = version.content as { scenes: object[] };
    content.scenes[1] = {
      ...content.scenes[1],
      speaker: null,
      assetId: clip.id,
      sfx: null,
      shade: null,
      clipStartSec: 1,
    };
    await prisma.scriptVersion.update({ where: { id: version.id }, data: { content } });

    await createRenderHandler({ prisma, storage, adapters: adapters(false), logger, tempDir })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );
    const v = await prisma.video.findUniqueOrThrow({
      where: { id: s.video.id },
      include: { scenes: { orderBy: { index: 'asc' } } },
    });
    expect(v.status).toBe('READY');
    const out = join(tempDir, 'best-out.mp4');
    const rendered = await prisma.asset.findUniqueOrThrow({ where: { id: v.outputAssetId ?? '' } });
    await writeFile(out, await storage.getBytes(rendered.storageKey));
    // Size of a frame's top strip (no text there) as a picture: black compresses to almost nothing.
    const strip = async (at: number) => {
      const png = join(tempDir, `f${String(at)}.png`);
      await ffmpeg(['-ss', String(at), '-i', out, '-frames:v', '1', '-vf', 'crop=180:20:0:0', png]);
      return (await readFile(png)).byteLength;
    };
    const end = v.durationSec ?? 0;
    expect(await strip(0.3)).toBeGreaterThan(4 * (await strip(end - 0.3)));
  }, 90_000);

  it('still fails on an unexpected animation error (not a provider answer)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['AI_ANIMATION']);
    const a = adapters(true);
    vi.spyOn(a.motion as FfmpegMockMotionAdapter, 'animate').mockRejectedValue(
      new Error('disk full'),
    );
    await expect(
      createRenderHandler({ prisma, storage, adapters: a, logger, tempDir })(
        fakeJob(s.payload(s.gj.id)),
        undefined,
      ),
    ).rejects.toThrow();
    expect((await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } })).status).not.toBe(
      'READY',
    );
  }, 90_000);

  it('fails clearly when AI animation is requested without a provider', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['AI_ANIMATION']);
    await expect(
      createRenderHandler({ prisma, storage, adapters: adapters(false), logger, tempDir })(
        fakeJob(s.payload(s.gj.id)),
        undefined,
      ),
    ).rejects.toThrow('AI animation is not configured');
    const v = await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } });
    expect([v.status, v.error]).toEqual([
      'FAILED',
      'AI animation is not configured; use template motion',
    ]);
    expect(existsSync(join(tempDir, 'videos', s.video.id))).toBe(false);
  });

  it('resumes from finished scenes after a failed attempt (P09-WK-07, P09-QA-02)', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, ['TEMPLATE', 'TEMPLATE']);
    const second = await prisma.videoScene.findFirstOrThrow({
      where: { videoId: s.video.id, index: 1 },
      include: { visualAsset: true },
    });
    const real = storage.getBytes.bind(storage);
    let broken = true;
    vi.spyOn(storage, 'getBytes').mockImplementation((key: string) =>
      broken && key === second.visualAsset.storageKey
        ? Promise.reject(new Error('storage timeout'))
        : real(key),
    );
    const handler = createRenderHandler({ prisma, storage, adapters: adapters(), logger, tempDir });
    await expect(handler(fakeJob(s.payload(s.gj.id), 0), undefined)).rejects.toThrow(
      'Rendering failed',
    );
    const dir = join(tempDir, 'videos', s.video.id);
    expect(existsSync(join(dir, 'scene_0.mp4.done'))).toBe(true);
    expect(existsSync(join(dir, 'scene_1.mp4.done'))).toBe(false);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } })).status).toBe(
      'RENDERING',
    );

    broken = false;
    await handler(fakeJob(s.payload(s.gj.id), 1), undefined);
    expect((await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } })).status).toBe(
      'READY',
    );
    expect(existsSync(dir)).toBe(false);
  }, 60_000);
});
