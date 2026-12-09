/** Phase 12 — custom thumbnails: validated and owner-scoped at request time, retried on their own. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Db, JobsService } from '../common/common';

// Adapters read their configuration when the controller module loads. `||=` so an empty value from .env is replaced too.
process.env.GOOGLE_CLIENT_ID ||= 'test-client';
process.env.GOOGLE_CLIENT_SECRET ||= 'test-secret';
process.env.INSTAGRAM_CLIENT_ID ||= 'test-ig';
const load = async () => (await import('./publishing.controller')).PublishingController;

const OWNER = { id: 'u1', email: 'a@b.c' };
const OTHER = { id: 'u2', email: 'x@y.z' };
const body = (thumbnailAssetId?: string) => ({
  platform: 'YOUTUBE' as const,
  socialAccountId: 'acc1',
  title: 'Why cats purr',
  description: '',
  hashtags: [],
  privacy: 'private' as const,
  format: null,
  confirm: true as const,
  ...(thumbnailAssetId ? { thumbnailAssetId } : {}),
});

function setup(pjOver: Record<string, unknown> = {}, sceneAssets: (string | null)[] = []) {
  const video = {
    id: 'v1',
    revision: 1,
    checksum: 'sum',
    scenes: sceneAssets.map((assetId) => ({ assetId })),
    approvals: [{ revision: 1, checksum: 'sum', decision: 'APPROVED', createdAt: new Date() }],
  };
  const assets: Record<string, { id: string; ownerId: string; type: string; mimeType: string; size: number; confirmed: boolean; generation?: unknown }> = {
    jpg: { id: 'jpg', ownerId: 'u1', type: 'IMAGE', mimeType: 'image/jpeg', size: 300_000, confirmed: true },
    webp: { id: 'webp', ownerId: 'u1', type: 'IMAGE', mimeType: 'image/webp', size: 300_000, confirmed: true },
    huge: { id: 'huge', ownerId: 'u1', type: 'IMAGE', mimeType: 'image/png', size: 5_000_000, confirmed: true },
    theirs: {
      id: 'theirs',
      ownerId: 'u2',
      type: 'IMAGE',
      mimeType: 'image/jpeg',
      size: 1000,
      confirmed: true,
      generation: { stock: { attribution: 'THEIRS', attributionRequired: true } },
    },
    ccby: {
      id: 'ccby',
      ownerId: 'u1',
      type: 'IMAGE',
      mimeType: 'image/jpeg',
      size: 300_000,
      confirmed: true,
      generation: { stock: { attribution: '“Volcano” by NASA, CC BY 2.0', attributionRequired: true } },
    },
    cc0: {
      id: 'cc0',
      ownerId: 'u1',
      type: 'IMAGE',
      mimeType: 'image/jpeg',
      size: 300_000,
      confirmed: true,
      generation: { stock: { attribution: '“Sea”, CC0 1.0', attributionRequired: false } },
    },
  };
  const created: Record<string, unknown>[] = [];
  const logs: Record<string, unknown>[] = [];
  const started: unknown[] = [];
  const pj = { id: 'pj1', status: 'PUBLISHED', remoteId: 'yt1', thumbnailAssetId: 'jpg', thumbnailSetAt: null, ...pjOver };
  const client = {
    providerCredential: { findMany: async () => [] },
    video: { findFirst: async () => video },
    socialAccount: { findFirst: async ({ where }: { where: { ownerId: string } }) => (where.ownerId === 'u1' ? { id: 'acc1', status: 'CONNECTED' } : null) },
    asset: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string; confirmed?: boolean } }) => {
        const a = assets[where.id];
        return a && a.ownerId === where.ownerId && (where.confirmed === undefined || a.confirmed === where.confirmed) ? a : null;
      },
      findMany: async ({ where }: { where: { id: { in: string[] }; ownerId: string } }) =>
        Object.values(assets).filter((a) => where.id.in.includes(a.id) && a.ownerId === where.ownerId),
    },
    publishJob: {
      findUnique: async () => null,
      findFirst: async ({ where }: { where: { id: string; socialAccount: { ownerId: string } } }) =>
        where.id === 'pj1' && where.socialAccount.ownerId === 'u1' ? pj : null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: 'new', ...data };
      },
    },
    publishLog: { create: async ({ data }: { data: Record<string, unknown> }) => logs.push(data) },
    auditEvent: { create: async () => ({}) },
  };
  const jobs = {
    start: async (...args: unknown[]) => {
      started.push(args);
      return { jobId: 'j1', status: 'QUEUED' };
    },
  } as unknown as JobsService;
  return { db: { client } as unknown as Db, jobs, created, logs, started };
}

test('a valid owned thumbnail is stored on the publish job', async () => {
  const Ctrl = await load();
  const { db, jobs, created } = setup();
  await new Ctrl(db, jobs).publish(OWNER, 'v1', body('jpg'));
  assert.equal(created[0]!.thumbnailAssetId, 'jpg');
  assert.equal(created[0]!.thumbnailSetAt, null);
});

test('publishing without a thumbnail stores none', async () => {
  const Ctrl = await load();
  const { db, jobs, created } = setup();
  await new Ctrl(db, jobs).publish(OWNER, 'v1', body());
  assert.equal(created[0]!.thumbnailAssetId, null);
});

test("another owner's image, or a missing one, is not found and nothing is queued", async () => {
  const Ctrl = await load();
  for (const id of ['theirs', 'nope']) {
    const { db, jobs, created, started } = setup();
    await assert.rejects(new Ctrl(db, jobs).publish(OWNER, 'v1', body(id)), NotFoundException);
    assert.equal(created.length + started.length, 0);
  }
});

test('images that break platform rules are rejected with the reasons', async () => {
  const Ctrl = await load();
  const { db, jobs } = setup();
  const ctrl = new Ctrl(db, jobs);
  await assert.rejects(ctrl.publish(OWNER, 'v1', body('webp')), (e: unknown) => {
    const r = (e as BadRequestException).getResponse() as { issues: string[] };
    return e instanceof BadRequestException && /JPEG or PNG/.test(r.issues[0]!);
  });
  await assert.rejects(ctrl.publish(OWNER, 'v1', body('huge')), BadRequestException);
});

test('platforms without API thumbnails reject a thumbnail', async () => {
  const Ctrl = await load();
  const { db, jobs } = setup();
  await assert.rejects(new Ctrl(db, jobs).publish(OWNER, 'v1', { ...body('jpg'), platform: 'INSTAGRAM', title: '' }), BadRequestException);
});

test('thumbnail retry is queued only for an uploaded post whose thumbnail is pending', async () => {
  const Ctrl = await load();
  const ok = setup();
  await new Ctrl(ok.db, ok.jobs).retryThumbnail(OWNER, 'pj1');
  assert.equal(ok.started.length, 1);
  assert.equal(ok.logs[0]!.event, 'thumbnail_retry_requested');

  const cases: Record<string, unknown>[] = [
    { thumbnailAssetId: null },
    { thumbnailSetAt: new Date() },
    { remoteId: null, status: 'FAILED' },
    { status: 'UPLOADING' },
  ];
  for (const c of cases) {
    const s = setup(c);
    await assert.rejects(new Ctrl(s.db, s.jobs).retryThumbnail(OWNER, 'pj1'), ConflictException, JSON.stringify(c));
    assert.equal(s.started.length, 0);
  }
});

test("another owner cannot retry someone else's thumbnail", async () => {
  const Ctrl = await load();
  const { db, jobs } = setup();
  await assert.rejects(new Ctrl(db, jobs).retryThumbnail(OTHER, 'pj1'), NotFoundException);
});

/* ------------- Phase 8: credits for CC BY / BY-SA stock images ------------- */

test('credits for attribution-required scene images and thumbnail are appended to the description', async () => {
  const Ctrl = await load();
  const { db, jobs, created } = setup({}, ['cc0', null, 'ccby', 'ccby']);
  await new Ctrl(db, jobs).publish(OWNER, 'v1', { ...body(), description: 'All about volcanoes.' });
  assert.equal(created[0]!.description, 'All about volcanoes.\n\nCredits:\n- “Volcano” by NASA, CC BY 2.0');
  const preview = await new Ctrl(db, jobs).credits(OWNER, 'v1');
  assert.deepEqual(preview, { credits: ['“Volcano” by NASA, CC BY 2.0'] });
});

test('another owner’s asset id adds no credits; no stock images means the description is unchanged', async () => {
  const Ctrl = await load();
  const { db, jobs, created } = setup({}, ['theirs', 'jpg']);
  await new Ctrl(db, jobs).publish(OWNER, 'v1', { ...body(), description: 'Plain.' });
  assert.equal(created[0]!.description, 'Plain.');
});

test('credits that push the description over the platform limit are refused, not cut', async () => {
  const Ctrl = await load();
  const { db, jobs, created, started } = setup({}, ['ccby']);
  await assert.rejects(new Ctrl(db, jobs).publish(OWNER, 'v1', { ...body(), description: 'x'.repeat(4990) }), (e: unknown) => {
    assert.ok(e instanceof BadRequestException);
    assert.match(JSON.stringify(e.getResponse()), /required image credits/);
    return true;
  });
  assert.equal(created.length, 0);
  assert.equal(started.length, 0);
});

test('an upload that was never confirmed cannot be a thumbnail', async () => {
  const Ctrl = await load();
  const { db, jobs, created } = setup();
  await assert.rejects(new Ctrl(db, jobs).publish(OWNER, 'v1', body('unconfirmed')), NotFoundException);
  assert.equal(created.length, 0);
});

test('a privacy the platform cannot honour is refused before anything is queued', async () => {
  const Ctrl = await load();
  const { db, jobs, created, started } = setup();
  await assert.rejects(
    new Ctrl(db, jobs).publish(OWNER, 'v1', { ...body(), platform: 'INSTAGRAM', privacy: 'private' }),
    (e: unknown) => e instanceof BadRequestException && /INSTAGRAM cannot post as private; choose public/.test(e.message),
  );
  await assert.rejects(
    new Ctrl(db, jobs).publish(OWNER, 'v1', { ...body(), platform: 'TIKTOK', privacy: 'unlisted' }),
    (e: unknown) => e instanceof BadRequestException && /public or private/.test(e.message),
  );
  assert.equal(created.length + started.length, 0);
});

test('a platform without app keys points to the setup page', async () => {
  const Ctrl = await load();
  const { db, jobs } = setup();
  await assert.rejects(
    new Ctrl(db, jobs).publish(OWNER, 'v1', { ...body(), platform: 'TIKTOK', privacy: 'private' }),
    (e: unknown) => e instanceof ConflictException && /add its app keys on the Social accounts page/.test(e.message),
  );
});
