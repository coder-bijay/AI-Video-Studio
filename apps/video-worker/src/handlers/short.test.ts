import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import type { Job } from '@uvs/queue';
import { sha256 } from '@uvs/storage';
import { ffmpeg, probe } from '@uvs/video-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryStorage, resetDb } from '../test-utils.js';
import { createShortHandler, shortSource } from './short.js';

const logger = createLogger({ service: 'test', level: 'silent' });
let prisma: PrismaClient;
let tempDir: string;
let wide: Uint8Array;
let tall: Uint8Array;

const clip = async (name: string, size: string) => {
  await ffmpeg(
    [
      ...['-f', 'lavfi', '-i', `testsrc2=s=${size}:r=30:d=4`],
      ...['-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=4', '-c:v', 'libx264', '-preset'],
      ...['ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', name],
    ],
    { cwd: tempDir },
  );
  return new Uint8Array(await readFile(join(tempDir, name)));
};

async function seed(storage: MemoryStorage, extra = false) {
  const owner = await prisma.user.create({
    data: { email: 'u@x.test', passwordHash: 'x', displayName: 'U' },
  });
  const ownerId = owner.id;
  const project = await prisma.project.create({
    data: { ownerId, name: 'P', category: 'ANIMALS_NATURE' },
  });
  const item = await prisma.contentItem.create({
    data: {
      ownerId,
      projectId: project.id,
      title: 'Cats',
      category: 'ANIMALS_NATURE',
      contentType: 'FICTIONAL',
    },
  });
  const script = await prisma.script.create({
    data: { ownerId, contentItemId: item.id, language: 'en', latestVersion: 1 },
  });
  const version = await prisma.scriptVersion.create({
    data: {
      ownerId,
      scriptId: script.id,
      version: 1,
      language: 'en',
      origin: 'GENERATED',
      content: {},
      contentHash: 'h',
      claimIds: [],
      notes: [],
      durationSec: 4,
    },
  });
  const file = async (key: string, bytes: Uint8Array) => {
    await storage.put(key, bytes, 'video/mp4');
    return prisma.asset.create({
      data: {
        ownerId,
        kind: 'VIDEO',
        origin: 'GENERATED',
        status: 'READY',
        storageKey: key,
        mimeType: 'video/mp4',
        title: key,
        license: 'test',
      },
    });
  };
  const main = await file('main', wide);
  const video = await prisma.video.create({
    data: {
      ownerId,
      contentItemId: item.id,
      scriptVersionId: version.id,
      revision: 1,
      language: 'en',
      mode: 'TEMPLATE',
      status: 'READY',
      settings: { width: 640, height: 360, fps: 30 },
      outputAssetId: main.id,
      checksum: sha256(wide),
    },
  });
  if (extra) {
    const format = await file('tall', tall);
    await prisma.videoFormat.create({
      data: {
        ownerId,
        videoId: video.id,
        preset: 'portrait-720',
        width: 180,
        height: 320,
        outputAssetId: format.id,
        checksum: sha256(tall),
        durationSec: 4,
        sizeBytes: tall.byteLength,
        validation: {},
      },
    });
  }
  const short = await prisma.videoShort.create({
    data: {
      ownerId,
      videoId: video.id,
      title: 'Hi',
      fromScene: 0,
      toScene: 0,
      startSec: 1,
      endSec: 3,
    },
  });
  const gj = await prisma.generationJob.create({
    data: {
      ownerId,
      type: 'video.short',
      entityType: 'video_short',
      entityId: short.id,
      correlationId: 'c',
    },
  });
  const job = (attemptsMade = 0) =>
    ({
      data: {
        schemaVersion: 1,
        correlationId: 'c',
        ownerId,
        entityId: short.id,
        generationJobId: gj.id,
        data: { shortId: short.id },
      },
      attemptsMade,
      opts: { attempts: 2 },
    }) as unknown as Job;
  return { video, short, gj, job };
}

describe('video.short handler', () => {
  beforeAll(async () => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
    tempDir = await mkdtemp(join(tmpdir(), 'uvs-short-handler-'));
    wide = await clip('wide.mp4', '640x360');
    tall = await clip('tall.mp4', '180x320');
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await rm(tempDir, { recursive: true, force: true });
  });
  beforeEach(() => resetDb(prisma));

  const run = (storage: MemoryStorage, job: Job) =>
    createShortHandler({ prisma, storage, logger, tempDir })(job, undefined);
  const made = async (storage: MemoryStorage, id: string) => {
    const short = await prisma.videoShort.findUniqueOrThrow({
      where: { id },
      include: { outputAsset: true },
    });
    const bytes = storage.objects.get(short.outputAsset?.storageKey ?? '')?.body;
    if (!bytes) throw new Error('no file');
    const path = join(tempDir, 'made.mp4');
    await writeFile(path, bytes);
    return { short, bytes, info: await probe(path) };
  };

  it('prefers the tallest file', () => {
    const files = [
      { width: 1920, height: 1080 },
      { width: 1080, height: 1920 },
      { width: 1080, height: 1080 },
    ];
    expect(shortSource(files)).toEqual({ width: 1080, height: 1920 });
    expect(shortSource([])).toBeNull();
  });

  it('turns part of a wide video into a 1080×1920 file and leaves the video unchanged', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage);
    await run(storage, s.job());
    const { short, bytes, info } = await made(storage, s.short.id);
    const v = info.streams.find((x) => x.codec_type === 'video');
    expect([v?.width, v?.height]).toEqual([1080, 1920]);
    expect(Number(info.format.duration)).toBeCloseTo(2, 0);
    expect(short.checksum).toBe(sha256(bytes));
    const gj = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect([gj.status, gj.progress]).toEqual(['SUCCEEDED', 100]);
    const after = await prisma.video.findUniqueOrThrow({ where: { id: s.video.id } });
    expect([after.checksum, after.outputAssetId]).toEqual([
      s.video.checksum,
      s.video.outputAssetId,
    ]);
    expect(existsSync(join(tempDir, 'videos', `short_${s.short.id}`))).toBe(false);
    // Run again: nothing is made twice.
    expect(await run(storage, s.job())).toEqual({ skipped: 'SUCCEEDED' });
  });

  it('cuts from the vertical format when the revision has one', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, true);
    await run(storage, s.job());
    const { info } = await made(storage, s.short.id);
    const v = info.streams.find((x) => x.codec_type === 'video');
    expect([v?.width, v?.height]).toEqual([180, 320]);
  });

  it('retries a passing failure, then fails with a plain reason', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage);
    storage.objects.delete('main');
    await expect(run(storage, s.job(0))).rejects.toThrow('could not be made');
    const job = () => prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect((await job()).status).toBe('RUNNING');
    await expect(run(storage, s.job(1))).rejects.toThrow('could not be made');
    expect(await job()).toMatchObject({ status: 'FAILED', error: 'The Short could not be made' });
  });

  it('does nothing for a stopped job', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage);
    await prisma.generationJob.update({ where: { id: s.gj.id }, data: { status: 'CANCELLED' } });
    expect(await run(storage, s.job())).toEqual({ skipped: 'CANCELLED' });
    expect(storage.objects.size).toBe(1);
  });
});
