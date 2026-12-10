import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import { MockSocialAdapter, PlatformError, sealTokens, TokenCipher } from '@uvs/publishing-core';
import type { Job } from '@uvs/queue';
import type { Platform } from '@uvs/shared-types';
import { sha256 } from '@uvs/storage';
import type { PublishJobPayload } from '@uvs/validation';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryStorage, resetDb } from '../test-utils.js';
import { createPublishHandler, queueJobId } from './publish.js';

const logger = createLogger({ service: 'test', level: 'silent' });
const cipher = new TokenCipher('MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=');
let prisma: PrismaClient;
let tempDir: string;

interface Requeued {
  payload: PublishJobPayload;
  jobId: string;
  delayMs: number;
}

function setup(opts: { maxPolls?: number } = {}) {
  const storage = new MemoryStorage();
  const adapters = {
    YOUTUBE: new MockSocialAdapter('YOUTUBE'),
    INSTAGRAM: new MockSocialAdapter('INSTAGRAM'),
    TIKTOK: new MockSocialAdapter('TIKTOK'),
  };
  const requeued: Requeued[] = [];
  const handler = createPublishHandler({
    prisma,
    storage,
    cipher,
    adapters: adapters,
    logger,
    tempDir,
    pollMs: 15_000,
    maxPolls: opts.maxPolls ?? 10,
    requeue: (payload, jobId, delayMs) => {
      requeued.push({ payload, jobId, delayMs });
      return Promise.resolve();
    },
  });
  return { storage, adapters, requeued, handler };
}

type Env = ReturnType<typeof setup>;

const fakeJob = (data: unknown, attemptsMade = 0, attempts = 3) =>
  ({
    data,
    attemptsMade,
    opts: { attempts },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;

async function seed(
  env: Env,
  o: {
    platform?: Platform;
    metadata?: Record<string, unknown>;
    scheduledAt?: Date;
    refreshToken?: string;
    tokenExpiresAt?: Date;
  } = {},
) {
  const platform = o.platform ?? 'YOUTUBE';
  const user = await prisma.user.create({
    data: { email: `u${String(Math.random())}@x.test`, passwordHash: 'x', displayName: 'U' },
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
      status: 'APPROVED',
    },
  });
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
      content: {},
      contentHash: 'h',
      claimIds: [],
      issues: [],
      notes: [],
      durationSec: 20,
    },
  });
  const bytes = new TextEncoder().encode(`mp4-${String(Math.random())}`);
  const checksum = sha256(bytes);
  const storageKey = `owners/${user.id}/videos/out.mp4`;
  env.storage.put(storageKey, bytes);
  const out = await prisma.asset.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      kind: 'VIDEO',
      origin: 'GENERATED',
      status: 'READY',
      storageKey,
      mimeType: 'video/mp4',
      sizeBytes: bytes.byteLength,
      checksum,
      title: 'video',
      license: 'test',
    },
  });
  const video = await prisma.video.create({
    data: {
      ownerId: user.id,
      contentItemId: item.id,
      scriptVersionId: version.id,
      revision: 1,
      language: 'en',
      mode: 'TEMPLATE',
      status: 'READY',
      settings: { width: 1080, height: 1920, fps: 30 },
      outputAssetId: out.id,
      checksum,
      durationSec: 20,
      sizeBytes: bytes.byteLength,
    },
  });
  const approval = await prisma.approval.create({
    data: {
      ownerId: user.id,
      contentItemId: item.id,
      videoId: video.id,
      revision: 1,
      checksum,
      decision: 'APPROVED',
      comment: 'ok',
      reviewerId: user.id,
    },
  });
  const remoteId = `remote-${platform.toLowerCase()}`;
  const sealed = sealTokens(
    cipher,
    { ownerId: user.id, platform, remoteId },
    {
      accessToken: 'mock-access-user',
      refreshToken: o.refreshToken ?? 'mock-refresh-user',
      expiresAt: o.tokenExpiresAt ?? new Date(Date.now() + 3600_000),
      refreshExpiresAt: null,
      scopes: ['all'],
    },
  );
  const account = await prisma.socialAccount.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      platform,
      remoteId,
      displayName: 'Demo',
      handle: 'demo',
      ...sealed,
    },
  });
  const request = await prisma.publishRequest.create({
    data: {
      ownerId: user.id,
      videoId: video.id,
      revision: 1,
      checksum,
      approvalId: approval.id,
      idempotencyKey: crypto.randomUUID(),
      payloadHash: 'h',
      scheduledAt: o.scheduledAt ?? null,
    },
  });
  const job = await prisma.publishJob.create({
    data: {
      ownerId: user.id,
      requestId: request.id,
      contentItemId: item.id,
      videoId: video.id,
      revision: 1,
      checksum,
      approvalId: approval.id,
      socialAccountId: account.id,
      platform,
      metadata: {
        title: 'Why cats purr',
        caption: 'Cats purr for many reasons',
        hashtags: ['cats'],
        privacy: platform === 'TIKTOK' ? 'SELF_ONLY' : 'private',
        coverTimeSec: null,
        thumbnailAssetId: null,
        madeForKids: false,
        ...o.metadata,
      },
      scheduledAt: o.scheduledAt ?? null,
      status: o.scheduledAt ? 'SCHEDULED' : 'QUEUED',
      marker: `uvs${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    },
  });
  const payload = (attempt = 1): PublishJobPayload => ({
    schemaVersion: 1,
    correlationId: crypto.randomUUID(),
    ownerId: user.id,
    entityId: job.id,
    data: { publishJobId: job.id, attempt },
  });
  return { user, item, video, approval, account, job, storageKey, payload };
}

const reload = (id: string) =>
  prisma.publishJob.findUniqueOrThrow({ where: { id }, include: { logs: true } });

beforeAll(async () => {
  prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
  tempDir = await mkdtemp(join(tmpdir(), 'publish-test-'));
});
afterAll(async () => {
  await prisma.$disconnect();
  await rm(tempDir, { recursive: true, force: true });
});
beforeEach(async () => {
  await resetDb(prisma);
  MockSocialAdapter.posts.clear();
});

describe('publishing.publish', () => {
  it('uploads, polls processing as delayed follow-ups, then marks the post and item published', async () => {
    const env = setup();
    const s = await seed(env);
    await expect(env.handler(fakeJob(s.payload()), undefined)).resolves.toMatchObject({
      processing: expect.any(String) as string,
    });
    let j = await reload(s.job.id);
    expect(j.status).toBe('PROCESSING');
    expect(j.attempts).toBe(1);
    expect(j.polls).toBe(1);
    expect(j.remoteId).toMatch(/^mock-youtube-/);
    expect(env.requeued).toEqual([
      expect.objectContaining({ jobId: queueJobId(s.job.id, 2), delayMs: 15_000 }),
    ]);
    // The upload carried the approved metadata and the AI label.
    const post = MockSocialAdapter.posts.get(j.remoteId ?? '');
    expect(post?.meta).toMatchObject({ title: 'Why cats purr', aiGenerated: true });

    // The follow-up only asks for the status; it never uploads again.
    await env.handler(fakeJob(env.requeued[0]?.payload), undefined);
    j = await reload(s.job.id);
    expect(j.status).toBe('PUBLISHED');
    expect(j.remoteUrl).toContain('mock.social.invalid/youtube');
    expect(j.publishedAt).not.toBeNull();
    expect(env.adapters.YOUTUBE.uploads).toBe(1);
    expect(j.logs.map((l) => l.event)).toEqual(
      expect.arrayContaining(['uploading', 'uploaded', 'processing', 'published']),
    );
    const item = await prisma.contentItem.findUniqueOrThrow({ where: { id: s.item.id } });
    expect(item.status).toBe('PUBLISHED');
    // One upload is recorded against the project and the publish job (AC-13.3).
    const usage = await prisma.usageEvent.findMany({ where: { publishJobId: s.job.id } });
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      kind: 'PUBLISH',
      unit: 'uploads',
      projectId: s.item.projectId,
    });

    // A duplicate delivery of a finished job does nothing.
    await expect(env.handler(fakeJob(s.payload()), undefined)).resolves.toEqual({
      skipped: 'PUBLISHED',
    });
    expect(env.adapters.YOUTUBE.uploads).toBe(1);
  });

  it('waits when a scheduled job wakes up early', async () => {
    const env = setup();
    const at = new Date(Date.now() + 3600_000);
    const s = await seed(env, { scheduledAt: at });
    const r = await env.handler(fakeJob(s.payload()), undefined);
    expect(r).toEqual({ waiting: at.toISOString() });
    expect(env.requeued).toHaveLength(1);
    expect(env.requeued[0]?.delayMs).toBeGreaterThan(3500_000);
    expect(env.adapters.YOUTUBE.uploads).toBe(0);
    expect((await reload(s.job.id)).status).toBe('SCHEDULED');
  });

  it('refuses to publish when the approval was withdrawn or a newer revision exists', async () => {
    const env = setup();
    const s = await seed(env);
    await prisma.approval.update({
      where: { id: s.approval.id },
      data: { revokedAt: new Date(), revokedReason: 'rejected' },
    });
    await expect(env.handler(fakeJob(s.payload()), undefined)).rejects.toThrow(
      /no longer approved/,
    );
    const j = await reload(s.job.id);
    expect(j.status).toBe('FAILED');
    expect(j.errorKind).toBe('APPROVAL_STALE');
    expect(env.adapters.YOUTUBE.uploads).toBe(0);

    const env2 = setup();
    const s2 = await seed(env2);
    await prisma.video.create({
      data: {
        ownerId: s2.video.ownerId,
        contentItemId: s2.video.contentItemId,
        scriptVersionId: s2.video.scriptVersionId,
        revision: 2,
        language: 'en',
        mode: 'TEMPLATE',
        status: 'RENDERING',
        settings: {},
      },
    });
    await expect(env2.handler(fakeJob(s2.payload()), undefined)).rejects.toThrow(
      /no longer approved/,
    );
    expect((await reload(s2.job.id)).errorKind).toBe('APPROVAL_STALE');
  });

  it('refuses a stored file that no longer matches the approved checksum', async () => {
    const env = setup();
    const s = await seed(env);
    env.storage.put(s.storageKey, new TextEncoder().encode('something else'));
    await expect(env.handler(fakeJob(s.payload()), undefined)).rejects.toThrow(/no longer matches/);
    const j = await reload(s.job.id);
    expect(j.errorKind).toBe('OUTPUT_TAMPERED');
    expect(env.adapters.YOUTUBE.uploads).toBe(0);
  });

  /** Adds a 16:9 file to the seeded revision; `approved` puts it in the approval's snapshot. */
  async function addFormat(env: Env, s: Awaited<ReturnType<typeof seed>>, approved: boolean) {
    const bytes = new TextEncoder().encode(`mp4-landscape-${String(Math.random())}`);
    const checksum = sha256(bytes);
    const storageKey = `owners/${s.item.ownerId}/videos/landscape.mp4`;
    env.storage.put(storageKey, bytes);
    const out = await prisma.asset.create({
      data: {
        ownerId: s.item.ownerId,
        kind: 'VIDEO',
        origin: 'GENERATED',
        status: 'READY',
        storageKey,
        mimeType: 'video/mp4',
        sizeBytes: bytes.byteLength,
        checksum,
        title: 'video 16:9',
        license: 'test',
      },
    });
    await prisma.videoFormat.create({
      data: {
        ownerId: s.item.ownerId,
        videoId: s.job.videoId,
        preset: 'landscape-1080',
        width: 1920,
        height: 1080,
        outputAssetId: out.id,
        checksum,
        durationSec: 20,
        sizeBytes: bytes.byteLength,
        validation: { passed: true },
      },
    });
    const main = (await prisma.video.findUniqueOrThrow({ where: { id: s.job.videoId } })).checksum;
    await prisma.approval.update({
      where: { id: s.job.approvalId },
      data: {
        formatChecksums: approved
          ? { 'portrait-1080': main, 'landscape-1080': checksum }
          : { 'portrait-1080': main },
      },
    });
    await prisma.publishJob.update({
      where: { id: s.job.id },
      data: { format: 'landscape-1080', checksum },
    });
    return { storageKey };
  }

  it('sends an approved extra format, checked against its own file (Phase 22)', async () => {
    const env = setup();
    const s = await seed(env);
    await addFormat(env, s, true);
    // The main file is not what this job sends, so changing it does not matter here...
    env.storage.put(s.storageKey, new TextEncoder().encode('something else'));
    await env.handler(fakeJob(s.payload()), undefined);
    const j = await reload(s.job.id);
    expect(j.status).not.toBe('FAILED');
    expect(env.adapters.YOUTUBE.uploads).toBe(1);
  });

  it('refuses an extra format the approval does not cover, or whose file changed', async () => {
    const env = setup();
    const s = await seed(env);
    await addFormat(env, s, false);
    await expect(env.handler(fakeJob(s.payload()), undefined)).rejects.toThrow(
      /no longer approved/,
    );
    expect((await reload(s.job.id)).errorKind).toBe('APPROVAL_STALE');

    const t = await seed(env);
    const f = await addFormat(env, t, true);
    env.storage.put(f.storageKey, new TextEncoder().encode('tampered'));
    await expect(env.handler(fakeJob(t.payload()), undefined)).rejects.toThrow(/no longer matches/);
    expect((await reload(t.job.id)).errorKind).toBe('OUTPUT_TAMPERED');
    expect(env.adapters.YOUTUBE.uploads).toBe(0);
  });

  it('reconciles a lost upload response instead of posting twice', async () => {
    const env = setup();
    const s = await seed(env);
    env.adapters.YOUTUBE.loseNextUploadResponse = true;
    await expect(env.handler(fakeJob(s.payload(), 0), undefined)).rejects.toThrow(/lost/);
    let j = await reload(s.job.id);
    expect(j.status).toBe('QUEUED');
    expect(j.attempts).toBe(1);
    expect(j.errorKind).toBe('UNAVAILABLE');
    expect(MockSocialAdapter.posts.size).toBe(1);

    // BullMQ retries: the post is found by its marker and not uploaded again.
    await env.handler(fakeJob(s.payload(), 1), undefined);
    j = await reload(s.job.id);
    expect(j.status).toBe('PUBLISHED');
    expect(env.adapters.YOUTUBE.uploads).toBe(1);
    expect(MockSocialAdapter.posts.size).toBe(1);
    expect(j.logs.some((l) => l.event === 'reconciled')).toBe(true);
  });

  it('marks the account revoked and fails when the token cannot be refreshed', async () => {
    const env = setup();
    const s = await seed(env, {
      refreshToken: 'mock-refresh-revoked',
      tokenExpiresAt: new Date(Date.now() + 60_000),
    });
    await expect(env.handler(fakeJob(s.payload()), undefined)).rejects.toThrow(/Reconnect/);
    const j = await reload(s.job.id);
    expect(j.status).toBe('FAILED');
    expect(j.errorKind).toBe('AUTH');
    const acct = await prisma.socialAccount.findUniqueOrThrow({ where: { id: s.account.id } });
    expect(acct.status).toBe('REVOKED');
    expect(acct.lastError).toMatch(/revoked/);
  });

  it('refreshes an expiring token and stores it encrypted before posting', async () => {
    const env = setup();
    const s = await seed(env, { tokenExpiresAt: new Date(Date.now() + 60_000) });
    await env.handler(fakeJob(s.payload()), undefined);
    const acct = await prisma.socialAccount.findUniqueOrThrow({ where: { id: s.account.id } });
    expect(acct.accessTokenEnc).not.toBe(s.account.accessTokenEnc);
    expect(acct.accessTokenEnc).toMatch(/^enc:v1:/);
    expect(acct.accessTokenEnc).not.toContain('mock-access');
    expect(acct.tokenExpiresAt?.getTime()).toBeGreaterThan(Date.now() + 30 * 60_000);
    expect((await reload(s.job.id)).status).toBe('PROCESSING');
  });

  it('fails a disconnected account without calling the platform', async () => {
    const env = setup();
    const s = await seed(env);
    await prisma.socialAccount.update({
      where: { id: s.account.id },
      data: { status: 'EXPIRED' },
    });
    await expect(env.handler(fakeJob(s.payload()), undefined)).rejects.toThrow(/reconnected/);
    expect((await reload(s.job.id)).errorKind).toBe('AUTH');
    expect(env.adapters.YOUTUBE.uploads).toBe(0);
  });

  it('skips cancelled jobs and jobs that no longer exist', async () => {
    const env = setup();
    const s = await seed(env);
    await prisma.publishJob.update({
      where: { id: s.job.id },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    await expect(env.handler(fakeJob(s.payload()), undefined)).resolves.toEqual({
      skipped: 'CANCELLED',
    });
    const other = { ...s.payload(), data: { publishJobId: crypto.randomUUID(), attempt: 1 } };
    await expect(env.handler(fakeJob(other), undefined)).resolves.toEqual({ skipped: 'missing' });
    // Another owner's id never matches.
    const foreign = { ...s.payload(), ownerId: crypto.randomUUID() };
    await prisma.publishJob.update({ where: { id: s.job.id }, data: { status: 'QUEUED' } });
    await expect(env.handler(fakeJob(foreign), undefined)).resolves.toEqual({ skipped: 'missing' });
    expect(env.adapters.YOUTUBE.uploads).toBe(0);
  });

  it('rejects an invalid payload', async () => {
    const env = setup();
    await expect(env.handler(fakeJob({ nope: true }), undefined)).rejects.toThrow(/Invalid/);
  });

  it('re-checks TikTok privacy options at send time', async () => {
    const env = setup();
    const s = await seed(env, { platform: 'TIKTOK', metadata: { privacy: 'FOLLOWER_OF_CREATOR' } });
    await expect(env.handler(fakeJob(s.payload()), undefined)).rejects.toThrow();
    const j = await reload(s.job.id);
    expect(j.status).toBe('FAILED');
    expect(j.errorKind).toBe('INVALID');
    expect(env.adapters.TIKTOK.uploads).toBe(0);
  });

  it('stops polling after the limit, keeps the handle, and a retry only checks the status', async () => {
    const env = setup({ maxPolls: 0 });
    const s = await seed(env);
    await expect(env.handler(fakeJob(s.payload()), undefined)).rejects.toThrow(/still processing/);
    let j = await reload(s.job.id);
    expect(j.status).toBe('FAILED');
    expect(j.errorKind).toBe('TIMEOUT');
    expect(j.remoteId).not.toBeNull();

    // A retry (as the API does it) keeps the handle, so nothing is uploaded again.
    await prisma.publishJob.update({
      where: { id: s.job.id },
      data: { status: 'QUEUED', polls: 0, error: null, errorKind: null },
    });
    const env2 = setup();
    await env2.handler(fakeJob(s.payload(2)), undefined);
    j = await reload(s.job.id);
    expect(j.status).toBe('PUBLISHED');
    expect(env.adapters.YOUTUBE.uploads + env2.adapters.YOUTUBE.uploads).toBe(1);
  });

  it('retries outages with backoff and fails cleanly on the last attempt', async () => {
    const env = setup();
    const s = await seed(env);
    env.adapters.YOUTUBE.failNextUpload = new PlatformError('UNAVAILABLE', 'YouTube is down');
    await expect(env.handler(fakeJob(s.payload(), 0, 3), undefined)).rejects.toThrow(/down/);
    expect((await reload(s.job.id)).status).toBe('QUEUED');

    env.adapters.YOUTUBE.failNextUpload = new PlatformError('UNAVAILABLE', 'YouTube is down');
    await expect(env.handler(fakeJob(s.payload(), 2, 3), undefined)).rejects.toThrow(/down/);
    const j = await reload(s.job.id);
    expect(j.status).toBe('FAILED');
    expect(j.errorKind).toBe('UNAVAILABLE');
    expect(j.error).toBe('YouTube is down');
  });

  it('fails at once on a permanent platform error', async () => {
    const env = setup();
    const s = await seed(env);
    env.adapters.YOUTUBE.failNextUpload = new PlatformError('INVALID', 'Title too long');
    await expect(env.handler(fakeJob(s.payload(), 0, 3), undefined)).rejects.toThrow(/too long/);
    const j = await reload(s.job.id);
    expect(j.status).toBe('FAILED');
    expect(j.errorKind).toBe('INVALID');
  });

  it('expires the account when the platform refuses the token mid-upload', async () => {
    const env = setup();
    const s = await seed(env);
    env.adapters.YOUTUBE.failNextUpload = new PlatformError('AUTH', 'Token rejected');
    await expect(env.handler(fakeJob(s.payload()), undefined)).rejects.toThrow(/rejected/);
    const acct = await prisma.socialAccount.findUniqueOrThrow({ where: { id: s.account.id } });
    expect(acct.status).toBe('EXPIRED');
    expect((await reload(s.job.id)).errorKind).toBe('AUTH');
  });

  it('uses the poster as the YouTube thumbnail and never leaves temp files behind', async () => {
    const env = setup();
    const s = await seed(env);
    const posterBytes = new Uint8Array([1, 2, 3]);
    env.storage.put('poster.jpg', posterBytes);
    const poster = await prisma.asset.create({
      data: {
        ownerId: s.user.id,
        kind: 'IMAGE',
        origin: 'GENERATED',
        status: 'READY',
        storageKey: 'poster.jpg',
        mimeType: 'image/jpeg',
        title: 'poster',
        license: 'test',
      },
    });
    await prisma.video.update({ where: { id: s.video.id }, data: { posterAssetId: poster.id } });
    await env.handler(fakeJob(s.payload()), undefined);
    const j = await reload(s.job.id);
    expect(MockSocialAdapter.posts.get(j.remoteId ?? '')?.meta.thumbnail?.mimeType).toBe(
      'image/jpeg',
    );
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(join(tempDir, 'publish'))).toEqual([]);
  });

  it('prefers the designed thumbnail over the plain poster (P24-06)', async () => {
    const env = setup();
    const s = await seed(env);
    const image = async (key: string, bytes: number[]) => {
      env.storage.put(key, new Uint8Array(bytes));
      return prisma.asset.create({
        data: {
          ownerId: s.user.id,
          kind: 'IMAGE',
          origin: 'GENERATED',
          status: 'READY',
          storageKey: key,
          mimeType: 'image/jpeg',
          title: key,
          license: 'test',
        },
      });
    };
    const poster = await image('poster.jpg', [1]);
    const thumb = await image('thumbnail.jpg', [7, 7, 7, 7]);
    await prisma.video.update({
      where: { id: s.video.id },
      data: { posterAssetId: poster.id, thumbnailAssetId: thumb.id },
    });
    await env.handler(fakeJob(s.payload()), undefined);
    const j = await reload(s.job.id);
    expect([
      ...(MockSocialAdapter.posts.get(j.remoteId ?? '')?.meta.thumbnail?.bytes ?? []),
    ]).toEqual([7, 7, 7, 7]);
  });
});
