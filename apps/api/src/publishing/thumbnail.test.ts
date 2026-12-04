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
  confirm: true as const,
  ...(thumbnailAssetId ? { thumbnailAssetId } : {}),
});

function setup(pjOver: Record<string, unknown> = {}) {
  const video = { id: 'v1', revision: 1, checksum: 'sum', approvals: [{ revision: 1, checksum: 'sum', decision: 'APPROVED', createdAt: new Date() }] };
  const assets: Record<string, { id: string; ownerId: string; type: string; mimeType: string; size: number; confirmed: boolean }> = {
    jpg: { id: 'jpg', ownerId: 'u1', type: 'IMAGE', mimeType: 'image/jpeg', size: 300_000, confirmed: true },
    webp: { id: 'webp', ownerId: 'u1', type: 'IMAGE', mimeType: 'image/webp', size: 300_000, confirmed: true },
    huge: { id: 'huge', ownerId: 'u1', type: 'IMAGE', mimeType: 'image/png', size: 5_000_000, confirmed: true },
    theirs: { id: 'theirs', ownerId: 'u2', type: 'IMAGE', mimeType: 'image/jpeg', size: 1000, confirmed: true },
  };
  const created: Record<string, unknown>[] = [];
  const logs: Record<string, unknown>[] = [];
  const started: unknown[] = [];
  const pj = { id: 'pj1', status: 'PUBLISHED', remoteId: 'yt1', thumbnailAssetId: 'jpg', thumbnailSetAt: null, ...pjOver };
  const client = {
    video: { findFirst: async () => video },
    socialAccount: { findFirst: async ({ where }: { where: { ownerId: string } }) => (where.ownerId === 'u1' ? { id: 'acc1', status: 'CONNECTED' } : null) },
    asset: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) => {
        const a = assets[where.id];
        return a && a.ownerId === where.ownerId ? a : null;
      },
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
