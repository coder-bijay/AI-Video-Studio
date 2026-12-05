/** Phase 2 — the video library is owner-scoped; re-create starts the flow over and copies only inputs. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { LibraryQuery, RecreateContentItemSchema } from '@avs/validation';
import type { Db, JobsService, Storage } from '../common/common';
import { LibraryController, summarize } from './library.controller';

const OWNER = { id: 'u1', email: 'a@b.c' };
const OTHER = { id: 'u2', email: 'x@y.z' };
type AssetWhere = { id: { in: string[] }; ownerId: string; confirmed: boolean; type: { in: string[] } };

function setup() {
  const src = {
    id: 'ci1',
    projectId: 'p1',
    prompt: 'How cats see at night',
    languages: ['en'],
    targetDurationSec: 30,
    mediaAssetIds: ['img', 'gone'],
    voiceSettings: { voiceId: 'v1' },
    project: { ownerId: 'u1' },
  };
  const created: Record<string, unknown>[] = [];
  const found: unknown[] = [];
  const started: unknown[] = [];
  const client = {
    contentItem: {
      findFirst: async ({ where }: { where: { id: string; project: { ownerId: string } } }) =>
        where.id === src.id && where.project.ownerId === src.project.ownerId ? src : null,
      create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: 'ci2', ...data }),
      findMany: async (args: unknown) => (found.push(args), []),
    },
    project: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) =>
        ['p1', 'p2'].includes(where.id) && where.ownerId === 'u1' ? { id: where.id } : null,
    },
    asset: {
      findMany: async ({ where }: { where: AssetWhere }) =>
        [
          { id: 'img', ownerId: 'u1' },
          { id: 'clip', ownerId: 'u1' },
        ].filter((a) => where.id.in.includes(a.id) && a.ownerId === where.ownerId),
    },
  };
  const jobs = { start: async (...a: unknown[]) => (started.push(a), { jobId: 'j9', status: 'QUEUED' }) } as unknown as JobsService;
  return { ctrl: new LibraryController({ client } as unknown as Db, jobs, {} as Storage), created, found, started };
}

test('re-create copies the inputs (dropping media that is gone) and queues a fresh classification', async () => {
  const { ctrl, created, started } = setup();
  const r = await ctrl.recreate(OWNER, 'ci1', RecreateContentItemSchema.parse({}));
  assert.equal(r.jobId, 'j9');
  const d = created[0]!;
  assert.equal(d.prompt, 'How cats see at night');
  assert.equal(d.targetDurationSec, 30);
  assert.deepEqual(d.mediaAssetIds, ['img']);
  assert.deepEqual(d.voiceSettings, { voiceId: 'v1' });
  // Nothing from the old flow: no status, research, script, video or approval is carried.
  for (const k of ['status', 'contentType', 'safetyChecked', 'researchReports', 'scripts', 'topic']) assert.equal(k in d, false, k);
  assert.deepEqual((started[0] as unknown[]).slice(1, 3), ['CLASSIFY', 'classify']);
});

test('re-create with changes: new prompt, length, project and media', async () => {
  const { ctrl, created } = setup();
  await ctrl.recreate(
    OWNER,
    'ci1',
    RecreateContentItemSchema.parse({ prompt: 'Dogs at night', targetDurationSec: null, projectId: 'p2', mediaAssetIds: ['clip'] }),
  );
  assert.deepEqual(
    [created[0]!.prompt, created[0]!.targetDurationSec, created[0]!.projectId, created[0]!.mediaAssetIds],
    ['Dogs at night', null, 'p2', ['clip']],
  );
});

test("re-create refuses another owner's item, project or media", async () => {
  const { ctrl, created } = setup();
  await assert.rejects(ctrl.recreate(OTHER, 'ci1', RecreateContentItemSchema.parse({})), NotFoundException);
  await assert.rejects(ctrl.recreate(OWNER, 'ci1', RecreateContentItemSchema.parse({ projectId: 'theirs' })), NotFoundException);
  await assert.rejects(ctrl.recreate(OWNER, 'ci1', RecreateContentItemSchema.parse({ mediaAssetIds: ['theirs'] })), NotFoundException);
  assert.equal(created.length, 0);
});

test('library lists only the caller’s items and applies search/status filters', async () => {
  const { ctrl, found } = setup();
  await ctrl.list(OWNER, LibraryQuery.parse({ q: 'cats', status: 'APPROVED', take: '5' }));
  const where = (found[0] as { where: Record<string, unknown>; take: number }).where;
  assert.deepEqual(where.project, { ownerId: 'u1' });
  assert.equal(where.status, 'APPROVED');
  assert.equal((found[0] as { take: number }).take, 6);
  assert.equal(LibraryQuery.safeParse({ status: 'NOPE' }).success, false);
});

test('summary: title from the newest script, approval only for the exact revision + checksum', () => {
  const base = {
    id: 'ci1',
    prompt: 'p',
    topic: 't',
    contentType: 'FACTUAL',
    status: 'IN_REVIEW',
    targetDurationSec: 30,
    createdAt: new Date(),
    updatedAt: new Date(),
    project: { id: 'p1', name: 'Cats' },
  };
  const video = (approvals: { revision: number; checksum: string; decision: string }[]) => ({
    id: 'v2',
    revision: 2,
    renderStatus: 'READY',
    durationSec: 29.5,
    checksum: 'c2',
    approvals,
    publishJobs: [
      { platform: 'YOUTUBE', status: 'PUBLISHED', remoteUrl: 'https://youtu.be/x' },
      { platform: 'TIKTOK', status: 'FAILED', remoteUrl: null },
    ],
  });
  const s = summarize({
    ...base,
    scripts: [{ versions: [{ content: { title: 'Night vision' }, videos: [video([{ revision: 2, checksum: 'c2', decision: 'APPROVED' }])] }] }],
  });
  assert.equal(s.title, 'Night vision');
  assert.equal(s.latestVideo?.approved, true);
  assert.deepEqual(s.latestVideo?.published, [{ platform: 'YOUTUBE', url: 'https://youtu.be/x' }]);
  const stale = summarize({ ...base, scripts: [{ versions: [{ content: {}, videos: [video([{ revision: 1, checksum: 'c1', decision: 'APPROVED' }])] }] }] });
  assert.equal(stale.latestVideo?.approved, false);
  assert.equal(stale.title, null);
  assert.equal(summarize({ ...base, scripts: [] }).latestVideo, null);
});
