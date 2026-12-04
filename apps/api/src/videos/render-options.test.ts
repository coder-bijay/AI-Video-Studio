/** Phase 9 — the chosen template and caption options are stored on the new revision. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { RenderOptionsSchema } from '@avs/validation';
import type { Db, JobsService, Storage } from '../common/common';
import { VideosController } from './videos.controller';

function setup() {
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
    contentItem: { update: async () => ({}) },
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
