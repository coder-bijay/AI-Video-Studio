/** Phase 9 — the chosen template and caption options are stored on the new revision. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { RenderOptionsSchema } from '@avs/validation';
import type { Db, JobsService, Storage } from '../common/common';
import { VideosController } from './videos.controller';

function setup(mediaAssetIds: string[] = []) {
  const created: Record<string, unknown>[] = [];
  const script = {
    title: 'Why cats purr',
    scenes: [
      { order: 1, durationSec: 4, narration: 'n', mode: 'TEMPLATE_MOTION', claimIds: [], transition: 'crossfade' },
      { order: 2, durationSec: 5, narration: 'm', mode: 'TEMPLATE_MOTION', claimIds: [] },
    ],
  };
  const client = {
    scriptVersion: {
      findFirst: async ({ where }: { where: { id: string; script: { contentItem: { project: { ownerId: string } } } } }) =>
        where.id === 'sv1' && where.script.contentItem.project.ownerId === 'u1'
          ? { id: 'sv1', content: script, script: { contentItemId: 'ci1', contentItem: { project: {} } } }
          : null,
    },
    video: {
      findFirst: async () => ({ revision: 2 }),
      create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: 'v3', revision: data.revision }),
    },
    contentItem: { update: async () => ({}), findUnique: async () => ({ mediaAssetIds }) },
    asset: {
      findMany: async ({ where }: { where: { id: { in: string[] }; ownerId: string; confirmed: boolean; type: { in: string[] } } }) =>
        [
          { id: 'img', ownerId: 'u1', confirmed: true, type: 'IMAGE' },
          { id: 'clip', ownerId: 'u1', confirmed: true, type: 'VIDEO' },
          { id: 'theirs', ownerId: 'u2', confirmed: true, type: 'IMAGE' },
          { id: 'scanning', ownerId: 'u1', confirmed: false, type: 'IMAGE' },
          { id: 'song', ownerId: 'u1', confirmed: true, type: 'AUDIO' },
        ].filter((a) => where.id.in.includes(a.id) && a.ownerId === where.ownerId && a.confirmed === where.confirmed && where.type.in.includes(a.type)),
    },
  };
  const jobs = { start: async () => ({ jobId: 'j1', status: 'QUEUED' }) } as unknown as JobsService;
  const ctrl = new VideosController({ client } as unknown as Db, jobs, {} as Storage);
  return { ctrl, created };
}

test('a render stores the template, caption and title choices with the revision', async () => {
  const { ctrl, created } = setup();
  const r = await ctrl.generate({ id: 'u1', email: 'a@b.c' }, 'sv1', RenderOptionsSchema.parse({ template: 'kids', captions: false }));
  assert.equal(r.revision, 3);
  const out = created[0]!.outputSettings as Record<string, unknown>;
  assert.deepEqual(
    { template: out.template, captions: out.captions, titleCard: out.titleCard, targetDurationSec: out.targetDurationSec, width: out.width },
    { template: 'kids', captions: false, titleCard: true, targetDurationSec: 9, width: 1080 },
  );
});

test("another owner's script version is not found", async () => {
  const { ctrl } = setup();
  await assert.rejects(ctrl.generate({ id: 'u2', email: 'x@y.z' }, 'sv1', RenderOptionsSchema.parse({})), NotFoundException);
});

type CreatedScene = { order: number; assetId: string | null; mode: string };
const scenesOf = (c: Record<string, unknown>) => (c.scenes as { create: CreatedScene[] }).create.map((s) => [s.assetId, s.mode]);

test("the idea's own photos/clips go onto scenes in order; unusable ids drop out", async () => {
  const { ctrl, created } = setup(['theirs', 'scanning', 'song', 'clip', 'img']);
  await ctrl.generate({ id: 'u1', email: 'a@b.c' }, 'sv1', RenderOptionsSchema.parse({}));
  assert.deepEqual(scenesOf(created[0]!), [
    ['clip', 'USER_ASSET'],
    ['img', 'USER_ASSET'],
  ]);
  assert.equal('useItemMedia' in (created[0]!.outputSettings as object), false, 'not stored as an output setting');
});

test('useItemMedia: false renders template visuals only', async () => {
  const { ctrl, created } = setup(['img']);
  await ctrl.generate({ id: 'u1', email: 'a@b.c' }, 'sv1', RenderOptionsSchema.parse({ useItemMedia: false }));
  assert.deepEqual(scenesOf(created[0]!), [
    [null, 'TEMPLATE_MOTION'],
    [null, 'TEMPLATE_MOTION'],
  ]);
});
