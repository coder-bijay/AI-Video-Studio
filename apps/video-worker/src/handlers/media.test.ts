import { createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { KIDS_IMAGE_STYLE, ORIGINALITY_SUFFIX } from '@uvs/shared-types';
import type { Job } from '@uvs/queue';
import type { MediaJobPayload } from '@uvs/validation';
import {
  type ImageAdapter,
  type ImageInput,
  MediaProviderError,
  MockImageAdapter,
  MockVoiceAdapter,
  sniffMime,
  wavDuration,
} from '@uvs/video-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage, resetDb as reset } from '../test-utils.js';
import { createMediaHandler } from './media.js';

const logger = createLogger({ service: 'test', level: 'silent' });
let prisma: PrismaClient;

const scene = (kind: string, narration: string, durationSec: number) => ({
  kind,
  narration,
  onScreenText: narration.slice(0, 40),
  visualPrompt: `watercolor scene: ${narration}`,
  motionPrompt: 'slow zoom in',
  transition: 'CUT',
  durationSec,
  factual: false,
  claimIds: [],
});

async function seed(opts: { traceable?: boolean; content?: Record<string, unknown> } = {}) {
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
      title: 'Why cats purr',
      category: 'ANIMALS_NATURE',
      contentType: 'FICTIONAL',
    },
  });
  const script = await prisma.script.create({
    data: { ownerId: user.id, contentItemId: item.id, language: 'en', latestVersion: 1 },
  });
  const content = {
    language: 'en',
    title: 'Why cats purr',
    hook: 'Ever wondered why cats purr?',
    intro: 'Here is the story.',
    keyPoints: ['A point'],
    scenes: [
      scene('HOOK', 'Ever wondered why cats purr? NASA has not.', 4),
      scene('POINT', 'Purring is a soft, rumbling sound made while breathing.', 6),
    ],
    cta: 'Follow for more.',
    ending: 'Thanks for watching.',
    metadata: {
      title: 'Why cats purr',
      description: 'd',
      caption: 'c',
      hashtags: ['#cats'],
      thumbnailText: 'Purr',
    },
    ...opts.content,
  };
  const version = await prisma.scriptVersion.create({
    data: {
      ownerId: user.id,
      scriptId: script.id,
      version: 1,
      language: 'en',
      origin: 'GENERATED',
      content,
      contentHash: 'h',
      contextSnapshotId: null,
      claimIds: [],
      issues: [],
      traceable: opts.traceable ?? true,
      notes: [],
      durationSec: 10,
    },
  });
  const newJob = () =>
    prisma.generationJob.create({
      data: {
        ownerId: user.id,
        type: 'video.media',
        entityType: 'script_version_media',
        entityId: version.id,
        correlationId: 'c',
      },
    });
  const gj = await newJob();
  const payload = (generationJobId: string, data: Partial<MediaJobPayload['data']> = {}) => ({
    schemaVersion: 1,
    correlationId: 'c',
    ownerId: user.id,
    entityId: version.id,
    generationJobId,
    data: {
      scriptVersionId: version.id,
      voiceId: 'mock-narrator',
      speed: 1,
      pronunciations: [{ term: 'NASA', say: 'nassa' }],
      include: { voice: true, images: true, subtitles: true },
      regenerate: false,
      ...data,
    },
  });
  return { user, project, item, version, gj, newJob, payload };
}

const fakeJob = (data: unknown, attemptsMade = 0) =>
  ({
    data,
    attemptsMade,
    opts: { attempts: 2 },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;
const adapters = () => ({
  voice: new MockVoiceAdapter(),
  image: new MockImageAdapter(),
  motion: null,
});

describe('video.media handler (P08-BE-02..06)', () => {
  beforeAll(() => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(() => reset(prisma));

  it('stores narration, visuals and subtitles with provenance and selects them (AC-08.1/2)', async () => {
    const s = await seed();
    const storage = new MemoryStorage();
    await createMediaHandler({ prisma, storage, adapters: adapters(), logger })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );

    const assets = await prisma.asset.findMany({ orderBy: { createdAt: 'asc' } });
    expect(assets.map((a) => a.kind).sort()).toEqual([
      'AUDIO',
      'AUDIO',
      'IMAGE',
      'IMAGE',
      'SUBTITLE',
    ]);
    for (const a of assets) {
      expect(a.status).toBe('READY');
      expect(a.origin).toBe('GENERATED');
      expect(a.ownerId).toBe(s.user.id);
      expect(a.contentItemId).toBe(s.item.id);
      expect(a.generationJobId).toBe(s.gj.id);
      expect(a.storageKey.startsWith(`owners/${s.user.id}/projects/${s.project.id}/`)).toBe(true);
      expect(a.license).toMatch(a.kind === 'SUBTITLE' ? /script/ : /Placeholder/);
      expect(storage.objects.get(a.storageKey)?.body.byteLength).toBe(a.sizeBytes);
    }
    const voice = assets.find((a) => a.kind === 'AUDIO');
    expect(voice?.voiceId).toBe('mock-narrator');
    expect(voice?.prompt).toBe('Ever wondered why cats purr? NASA has not.');
    expect((voice?.metadata as { spokenText: string }).spokenText).toContain('nassa has not');
    const audio = storage.objects.get(voice?.storageKey ?? '');
    expect(sniffMime(audio?.body ?? new Uint8Array())).toBe('audio/wav');
    expect(wavDuration(audio?.body ?? new Uint8Array())).toBeCloseTo(voice?.durationSec ?? 0, 1);

    const vtt = new TextDecoder().decode(
      storage.objects.get(assets.find((a) => a.kind === 'SUBTITLE')?.storageKey ?? '')?.body,
    );
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('NASA has not.'); // subtitles keep the written spelling
    expect(vtt).toContain('00:00:04'); // scene 2 starts after scene 1's 4 seconds

    const sel = await prisma.mediaSelection.findMany({
      orderBy: [{ sceneIndex: 'asc' }, { role: 'asc' }],
    });
    expect(sel.map((x) => [x.sceneIndex, x.role])).toEqual([
      [-1, 'SUBTITLES'],
      [0, 'VOICE'],
      [0, 'VISUAL'],
      [1, 'VOICE'],
      [1, 'VISUAL'],
    ]);
    const gj = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect([gj.status, gj.progress, gj.provider]).toEqual(['SUCCEEDED', 100, 'mock+mock']);
  });

  it('reuses successful assets on a re-run instead of calling providers again (P08-BE-06)', async () => {
    const s = await seed();
    const storage = new MemoryStorage();
    const a = adapters();
    await createMediaHandler({ prisma, storage, adapters: a, logger })(
      fakeJob(s.payload(s.gj.id)),
      undefined,
    );
    const synth = vi.spyOn(a.voice, 'synthesize');
    const gen = vi.spyOn(a.image, 'generate');
    const gj2 = await s.newJob();
    const r = await createMediaHandler({ prisma, storage, adapters: a, logger })(
      fakeJob(s.payload(gj2.id, { include: { voice: true, images: true, subtitles: false } })),
      undefined,
    );
    expect(r).toEqual({ scenes: 2, reused: 4 });
    expect(synth).not.toHaveBeenCalled();
    // Only new provider work is counted: 2 narrations + 2 images, nothing for the reused run.
    const usage = await prisma.usageEvent.findMany({ where: { ownerId: s.user.id } });
    expect(usage.map((u) => u.kind).sort()).toEqual(['IMAGE', 'IMAGE', 'VOICE', 'VOICE']);
    expect(usage.filter((u) => u.generationJobId === gj2.id)).toHaveLength(0);
    expect(gen).not.toHaveBeenCalled();

    const gj3 = await s.newJob();
    await createMediaHandler({ prisma, storage, adapters: a, logger })(
      fakeJob(
        s.payload(gj3.id, {
          voiceId: 'mock-bright',
          include: { voice: true, images: false, subtitles: false },
        }),
      ),
      undefined,
    );
    expect(synth).toHaveBeenCalledTimes(2); // a different voice is new work

    // Files lost in a storage switch are made again instead of reused.
    storage.objects.clear();
    const gj4 = await s.newJob();
    const r4 = await createMediaHandler({ prisma, storage, adapters: a, logger })(
      fakeJob(s.payload(gj4.id, { include: { voice: true, images: false, subtitles: false } })),
      undefined,
    );
    expect(r4).toEqual({ scenes: 2, reused: 0 });
    expect(synth).toHaveBeenCalledTimes(4);
  });

  it('keeps a visual the user uploaded unless asked to regenerate', async () => {
    const s = await seed();
    const upload = await prisma.asset.create({
      data: {
        ownerId: s.user.id,
        kind: 'IMAGE',
        origin: 'UPLOADED',
        status: 'READY',
        storageKey: 'k/upload.png',
        mimeType: 'image/png',
        title: 'Mine',
        license: 'Own photo',
      },
    });
    await prisma.mediaSelection.create({
      data: {
        ownerId: s.user.id,
        scriptVersionId: s.version.id,
        sceneIndex: 0,
        role: 'VISUAL',
        assetId: upload.id,
      },
    });
    await createMediaHandler({
      prisma,
      storage: new MemoryStorage(),
      adapters: adapters(),
      logger,
    })(fakeJob(s.payload(s.gj.id)), undefined);
    const sel = await prisma.mediaSelection.findFirstOrThrow({
      where: { sceneIndex: 0, role: 'VISUAL' },
    });
    expect(sel.assetId).toBe(upload.id);
  });

  it("uses the scene's own image or clip from the brief, never another owner's (Phase 15)", async () => {
    const s = await seed();
    const mk = (ownerId: string, key: string, kind: 'IMAGE' | 'VIDEO' = 'VIDEO') =>
      prisma.asset.create({
        data: {
          ownerId,
          kind,
          origin: 'UPLOADED',
          status: 'READY',
          storageKey: `k/${key}`,
          mimeType: kind === 'VIDEO' ? 'video/mp4' : 'image/png',
          title: key,
          license: 'Own footage',
        },
      });
    const clip = await mk(s.user.id, 'clip.mp4');
    const other = await prisma.user.create({
      data: { email: `o${String(Date.now())}@x.test`, passwordHash: 'x', displayName: 'O' },
    });
    const foreign = await mk(other.id, 'foreign.png', 'IMAGE');
    const content = s.version.content as { scenes: Record<string, unknown>[] };
    await prisma.scriptVersion.update({
      where: { id: s.version.id },
      data: {
        content: {
          ...content,
          scenes: [
            { ...content.scenes[0], assetId: clip.id },
            { ...content.scenes[1], assetId: foreign.id },
          ],
        },
      },
    });
    const run = async (gjId: string) =>
      createMediaHandler({ prisma, storage: new MemoryStorage(), adapters: adapters(), logger })(
        fakeJob(s.payload(gjId)),
        undefined,
      );
    await run(s.gj.id);
    const visuals = await prisma.mediaSelection.findMany({
      where: { role: 'VISUAL' },
      include: { asset: true },
      orderBy: { sceneIndex: 'asc' },
    });
    expect(visuals[0]?.assetId).toBe(clip.id);
    expect(visuals[1]?.asset.origin).toBe('GENERATED');
    expect(visuals[1]?.asset.ownerId).toBe(s.user.id);
    // Only one picture was generated: the scene with its own clip used no image provider call.
    expect(await prisma.usageEvent.count({ where: { kind: 'IMAGE' } })).toBe(1);
  });

  it('refuses script versions with blocking issues', async () => {
    const s = await seed({ traceable: false });
    await expect(
      createMediaHandler({ prisma, storage: new MemoryStorage(), adapters: adapters(), logger })(
        fakeJob(s.payload(s.gj.id)),
        undefined,
      ),
    ).rejects.toThrow(/blocking issues/);
    expect(await prisma.asset.count()).toBe(0);
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'FAILED',
    );
  });

  it('retries provider outages and fails cleanly on permanent errors', async () => {
    const s = await seed();
    const flaky: ImageAdapter = {
      provider: 'flaky',
      model: 'x',
      generate: () =>
        Promise.reject(new MediaProviderError('The image provider returned an error (503)', true)),
    };
    const handler = createMediaHandler({
      prisma,
      storage: new MemoryStorage(),
      adapters: { voice: new MockVoiceAdapter(), image: flaky, motion: null },
      logger,
    });
    await expect(handler(fakeJob(s.payload(s.gj.id)), undefined)).rejects.toThrow('(503)');
    let gj = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect(gj.status).toBe('RUNNING'); // BullMQ will retry
    // The narration that succeeded is kept and reused by the retry.
    expect(await prisma.asset.count({ where: { kind: 'AUDIO' } })).toBe(1);
    await expect(handler(fakeJob(s.payload(s.gj.id), 1), undefined)).rejects.toThrow('(503)');
    gj = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    // Still busy after every try: marked temporary, so autopilot tries again later.
    expect([gj.status, gj.error]).toEqual([
      'FAILED',
      'The image provider returned an error (503) (temporary)',
    ]);
    expect(await prisma.asset.count({ where: { kind: 'AUDIO' } })).toBe(1);

    const gj2 = await s.newJob();
    const refused: ImageAdapter = {
      provider: 'strict',
      model: 'x',
      generate: () =>
        Promise.reject(new MediaProviderError('The image provider refused this prompt', false)),
    };
    await expect(
      createMediaHandler({
        prisma,
        storage: new MemoryStorage(),
        adapters: { voice: new MockVoiceAdapter(), image: refused, motion: null },
        logger,
      })(fakeJob(s.payload(gj2.id)), undefined),
    ).rejects.toThrow('refused');
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: gj2.id } })).status).toBe(
      'FAILED',
    );
  });

  it('draws original characters, keeps them in the project library and reuses them', async () => {
    const s = await seed({
      content: {
        mode: 'KIDS_RHYME',
        characters: [
          { name: 'Pip the Penguin', description: 'a small round penguin, yellow scarf' },
        ],
        scenes: [
          {
            ...scene('POINT', 'Pip waves hello.', 4),
            visualPrompt: 'Pip with Peppa Pig, Disney style',
          },
          { ...scene('POINT', 'Pip counts to three.', 4), visualPrompt: 'Pip counting stars' },
        ],
      },
    });
    const calls: ImageInput[] = [];
    const drawer: ImageAdapter = {
      provider: 'drawer',
      model: 'd1',
      maxReferences: 4,
      generate: (input) => {
        calls.push(input);
        return new MockImageAdapter().generate(input);
      },
    };
    const storage = new MemoryStorage();
    const run = (jobId: string, regenerate: boolean) =>
      createMediaHandler({
        prisma,
        storage,
        adapters: { voice: new MockVoiceAdapter(), image: drawer, motion: null },
        logger,
      })(
        fakeJob(
          s.payload(jobId, {
            include: { voice: false, images: true, subtitles: false },
            regenerate,
          }),
        ),
        undefined,
      );
    await run(s.gj.id, false);

    // One character picture, then two scenes that both follow it.
    expect(calls).toHaveLength(3);
    const [sheet, first, second] = calls;
    expect([sheet?.width, sheet?.height]).toEqual([448, 448]);
    expect(sheet?.prompt).toContain('character reference of Pip the Penguin');
    for (const c of [first, second]) {
      expect(c?.references).toHaveLength(1);
      expect(c?.prompt).toContain('image 0 is Pip the Penguin');
      expect(c?.prompt).toContain(KIDS_IMAGE_STYLE);
      expect(c?.prompt).toContain(ORIGINALITY_SUFFIX);
      expect(c?.seed).toBe(sheet?.seed);
    }
    expect(first?.prompt).not.toMatch(/peppa|disney/i);
    expect(first?.prompt).toContain('Pip with original character');

    const kept = await prisma.asset.findMany({ where: { tags: { has: 'character' } } });
    expect(kept).toHaveLength(1);
    expect(kept[0]?.projectId).toBe(s.project.id);
    expect(kept[0]?.ownerId).toBe(s.user.id);
    expect(kept[0]?.title).toBe('Character · Pip the Penguin');

    // A new run, even one that redraws the scenes, keeps the same character design.
    calls.length = 0;
    await run((await s.newJob()).id, true);
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.references?.length === 1)).toBe(true);
    expect(await prisma.asset.count({ where: { tags: { has: 'character' } } })).toBe(1);
  });

  it('rejects malformed payloads', async () => {
    await expect(
      createMediaHandler({ prisma, storage: new MemoryStorage(), adapters: adapters(), logger })(
        fakeJob({ schemaVersion: 1, data: { voiceId: '../x' } }),
        undefined,
      ),
    ).rejects.toThrow('Invalid video.media payload');
  });
});
