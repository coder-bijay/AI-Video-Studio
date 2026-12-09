/** Post to all linked accounts: approval first, per-destination metadata and thumbnail, independent results. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Db, JobsService } from '../common/common';

process.env.GOOGLE_CLIENT_ID ||= 'test-client';
process.env.GOOGLE_CLIENT_SECRET ||= 'test-secret';
const load = async () => (await import('./publishing.controller')).PublishingController;

const OWNER = { id: 'u1', email: 'a@b.c' };
const ACCOUNTS = [
  { id: 'yt1', ownerId: 'u1', platform: 'YOUTUBE', displayName: 'Moto YT', status: 'CONNECTED', channelId: 'moto' },
  { id: 'ig1', ownerId: 'u1', platform: 'INSTAGRAM', displayName: 'Moto IG', status: 'CONNECTED', channelId: 'moto' },
  { id: 'yt2', ownerId: 'u1', platform: 'YOUTUBE', displayName: 'Cooking YT', status: 'CONNECTED', channelId: null },
];

function setup(opts: { approved?: boolean; thumbnail?: boolean } = {}) {
  const approved = opts.approved ?? true;
  const video = {
    id: 'v1',
    revision: 2,
    checksum: 'sum',
    scenes: [],
    approvals: approved ? [{ revision: 2, checksum: 'sum', decision: 'APPROVED', createdAt: new Date() }] : [],
    scriptVersion: {
      scriptId: 's1',
      content: {
        title: 'Why lions roar',
        metadata: { description: 'Lions roar to talk to their pride.', caption: 'Roar! 🦁', hashtags: ['#lions'], thumbnailText: 'LIONS ROAR' },
      },
    },
  };
  const created: Record<string, unknown>[] = [];
  const started: unknown[] = [];
  const client = {
    providerCredential: { findMany: async () => [] },
    video: { findFirst: async () => video },
    channel: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) => (where.id === 'moto' && where.ownerId === 'u1' ? { id: 'moto' } : null),
    },
    socialAccount: {
      findMany: async ({ where }: { where: { ownerId: string; channelId?: string; id: { notIn: string[] } } }) =>
        ACCOUNTS.filter((a) => a.ownerId === where.ownerId && (!where.channelId || a.channelId === where.channelId) && !where.id.notIn.includes(a.id)),
      findFirst: async ({ where }: { where: { id: string; ownerId: string; platform: string } }) =>
        ACCOUNTS.find((a) => a.id === where.id && a.ownerId === where.ownerId && a.platform === where.platform) ?? null,
    },
    script: {
      findUnique: async () => ({ contentItem: { topic: 'lions', prompt: 'lions', category: 'ANIMALS_NATURE', project: { category: 'OTHER', settings: {} } } }),
    },
    asset: {
      findMany: async () => [],
      findFirst: async ({ where }: { where: { id?: string; tags?: unknown } }) =>
        opts.thumbnail === false
          ? null
          : where.tags || where.id === 'thumb'
            ? { id: 'thumb', storageKey: 'u1/p/t.jpg', type: 'IMAGE', mimeType: 'image/jpeg', size: 90_000, confirmed: true }
            : null,
    },
    publishJob: {
      findUnique: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: `pj${created.length}`, ...data };
      },
    },
    publishLog: { create: async () => ({}) },
    auditEvent: { create: async () => ({}) },
  };
  const jobs = { start: async (...a: unknown[]) => (started.push(a), { jobId: 'j', status: 'QUEUED' }) } as unknown as JobsService;
  return { db: { client } as unknown as Db, jobs, created, started };
}

test('posts to every linked account with the script title, platform hashtags and the auto thumbnail; failures are per account', async () => {
  const Ctrl = await load();
  const { db, jobs, created, started } = setup();
  const { results } = await new Ctrl(db, jobs).publishAll(OWNER, 'v1', { privacy: 'public', skipAccountIds: [], confirm: true });
  assert.deepEqual(
    results.map((r) => [r.accountId, r.ok]),
    [
      ['yt1', true],
      ['ig1', false],
      ['yt2', true],
    ],
  );
  const ig = results.find((r) => r.accountId === 'ig1')!;
  assert.match(ig.ok ? '' : ig.error, /INSTAGRAM is not set up yet/);
  assert.equal(created.length, 2);
  assert.equal(started.length, 2);
  const yt = created[0]!;
  assert.equal(yt.title, 'Why lions roar');
  assert.equal(yt.description, 'Lions roar to talk to their pride.');
  assert.equal(yt.privacy, 'public');
  assert.equal(yt.thumbnailAssetId, 'thumb');
  assert.ok((yt.hashtags as string[]).includes('#shorts') && (yt.hashtags as string[]).includes('#lions'));
});

test('a channel limits the destinations, and skipped accounts are left out', async () => {
  const Ctrl = await load();
  const { db, jobs, created } = setup();
  const { results } = await new Ctrl(db, jobs).publishAll(OWNER, 'v1', { privacy: 'public', channelId: 'moto', skipAccountIds: ['ig1'], confirm: true });
  assert.deepEqual(
    results.map((r) => r.accountId),
    ['yt1'],
  );
  assert.equal(created.length, 1);
  await assert.rejects(
    new Ctrl(db, jobs).publishAll(OWNER, 'v1', { privacy: 'public', channelId: 'theirs', skipAccountIds: [], confirm: true }),
    NotFoundException,
  );
});

test('nothing is posted before this exact revision is approved, or with no linked account', async () => {
  const Ctrl = await load();
  const s = setup({ approved: false });
  await assert.rejects(new Ctrl(s.db, s.jobs).publishAll(OWNER, 'v1', { privacy: 'public', skipAccountIds: [], confirm: true }), ConflictException);
  assert.equal(s.created.length + s.started.length, 0);
  const none = setup();
  await assert.rejects(
    new Ctrl(none.db, none.jobs).publishAll(OWNER, 'v1', { privacy: 'public', skipAccountIds: ['yt1', 'ig1', 'yt2'], confirm: true }),
    /No linked social accounts/,
  );
});

test('without an auto thumbnail the post still goes out', async () => {
  const Ctrl = await load();
  const { db, jobs, created } = setup({ thumbnail: false });
  await new Ctrl(db, jobs).publishAll(OWNER, 'v1', { privacy: 'private', skipAccountIds: ['ig1'], confirm: true });
  assert.equal(created[0]!.thumbnailAssetId, null);
  assert.equal(created[0]!.privacy, 'private');
});
