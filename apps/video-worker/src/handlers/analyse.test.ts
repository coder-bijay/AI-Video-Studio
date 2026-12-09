import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import type { Job } from '@uvs/queue';
import { rhythmOf } from '@uvs/validation';
import { ffmpeg } from '@uvs/video-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryStorage, resetDb as reset } from '../test-utils.js';
import { createAnalyseHandler } from './analyse.js';

const logger = createLogger({ service: 'test', level: 'silent' });
let prisma: PrismaClient;
let dir: string;

const fakeJob = (data: unknown) =>
  ({
    data,
    attemptsMade: 0,
    opts: { attempts: 1 },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;

async function seed(storage: MemoryStorage, bytes: Uint8Array) {
  const user = await prisma.user.create({
    data: { email: `u${String(Date.now())}@x.test`, passwordHash: 'x', displayName: 'U' },
  });
  await storage.put('ref.mp4', bytes, 'video/mp4');
  const asset = await prisma.asset.create({
    data: {
      ownerId: user.id,
      kind: 'VIDEO',
      origin: 'UPLOADED',
      status: 'READY',
      storageKey: 'ref.mp4',
      mimeType: 'video/mp4',
      title: 'Reference',
      license: 'owner',
      metadata: { rhythmStatus: 'PENDING', note: 'kept' },
    },
  });
  const payload = {
    schemaVersion: 1,
    correlationId: 'c1',
    ownerId: user.id,
    entityId: asset.id,
    data: { assetId: asset.id },
  };
  return { user, asset, payload };
}

describe('video.analyse handler (P24-03)', () => {
  beforeAll(async () => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
    dir = await mkdtemp(join(tmpdir(), 'uvs-analyse-h-'));
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await rm(dir, { recursive: true, force: true });
  });
  beforeEach(() => reset(prisma));

  it('measures an uploaded video and stores its rhythm, length and size', async () => {
    const file = join(dir, 'two-shots.mp4');
    await ffmpeg([
      ...['-f', 'lavfi', '-i', 'color=red:s=256x144:d=2:r=25'],
      ...['-f', 'lavfi', '-i', 'color=white:s=256x144:d=2:r=25'],
      ...['-filter_complex', '[0][1]concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', file],
    ]);
    const storage = new MemoryStorage();
    const s = await seed(storage, await readFile(file));
    const handler = createAnalyseHandler({ prisma, storage, logger, tempDir: dir });
    expect(await handler(fakeJob(s.payload), undefined)).toEqual({ shots: 2 });
    const a = await prisma.asset.findUniqueOrThrow({ where: { id: s.asset.id } });
    expect(a.width).toBe(256);
    expect(a.height).toBe(144);
    expect(a.durationSec).toBeCloseTo(4, 0);
    const r = rhythmOf(a.metadata);
    expect(r.status).toBe('READY');
    expect(r.rhythm?.aspect).toBe('16:9');
    expect(r.rhythm?.cuts).toHaveLength(1);
    expect((a.metadata as { note?: string }).note).toBe('kept');
  });

  it('marks a file FFmpeg cannot read as failed, without retrying', async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, new TextEncoder().encode('not a video'));
    const handler = createAnalyseHandler({ prisma, storage, logger, tempDir: dir });
    await expect(handler(fakeJob(s.payload), undefined)).rejects.toThrow();
    const a = await prisma.asset.findUniqueOrThrow({ where: { id: s.asset.id } });
    expect(rhythmOf(a.metadata)).toMatchObject({
      status: 'FAILED',
      error: 'This video could not be read',
    });
  });

  it("skips another owner's or a missing asset", async () => {
    const storage = new MemoryStorage();
    const s = await seed(storage, new Uint8Array([1]));
    const handler = createAnalyseHandler({ prisma, storage, logger, tempDir: dir });
    const other = { ...s.payload, ownerId: '00000000-0000-4000-8000-000000000000' };
    expect(await handler(fakeJob(other), undefined)).toEqual({ skipped: 'asset not found' });
  });
});
