/** Phase 10 — scene visuals are owner-scoped: another owner's or an unconfirmed asset can't be attached. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { SceneEditSchema } from '@avs/validation';
import type { Db, JobsService, Storage } from '../common/common';
import { VideosController } from './videos.controller';

const OWNER = { id: 'u1', email: 'a@b.c' };
type A = { id: string; ownerId: string; confirmed: boolean; type: string };
const ASSETS: A[] = [
  { id: 'mine', ownerId: 'u1', confirmed: true, type: 'IMAGE' },
  { id: 'clip', ownerId: 'u1', confirmed: true, type: 'VIDEO' },
  { id: 'theirs', ownerId: 'u2', confirmed: true, type: 'IMAGE' },
  { id: 'pending', ownerId: 'u1', confirmed: false, type: 'IMAGE' },
  { id: 'voice', ownerId: 'u1', confirmed: true, type: 'AUDIO' },
];

function setup() {
  const created: Record<string, unknown>[] = [];
  const started: unknown[] = [];
  const video = {
    id: 'v1',
    revision: 1,
    scriptVersionId: 'sv1',
    outputSettings: {},
    approvals: [],
    scenes: [
      { id: 's1', videoId: 'v1', order: 1, durationSec: 4, narration: 'n', claimIds: [], assetId: null },
      { id: 's2', videoId: 'v1', order: 2, durationSec: 4, narration: 'm', claimIds: [], assetId: null },
    ],
  };
  const client = {
    video: {
      findFirst: async (q: { where: { id?: string } }) => (q.where.id === undefined ? { revision: 1 } : q.where.id === 'v1' ? video : null),
      create: async ({ data }: { data: Record<string, unknown> }) => (created.push(data), { id: 'v2', revision: data.revision }),
    },
    asset: {
      findMany: async ({ where }: { where: { id: { in: string[] }; ownerId: string; confirmed: boolean; type: { in: string[] } } }) =>
        ASSETS.filter((a) => where.id.in.includes(a.id) && a.ownerId === where.ownerId && a.confirmed === where.confirmed && where.type.in.includes(a.type)),
    },
  };
  const jobs = { start: async (...a: unknown[]) => (started.push(a), { jobId: 'j1', status: 'QUEUED' }) } as unknown as JobsService;
  return { ctrl: new VideosController({ client } as unknown as Db, jobs, {} as Storage), created, started };
}
const edit = (assetId: string | null, order = 1) => SceneEditSchema.parse({ scenes: [{ order, assetId }] });

test('the owner can attach their own confirmed image or video, or clear it', async () => {
  for (const id of ['mine', 'clip', null]) {
    const { ctrl, created } = setup();
    await ctrl.editScenes(OWNER, 'v1', edit(id));
    const scenes = (created[0]!.scenes as { create: { order: number; assetId: string | null }[] }).create;
    assert.equal(scenes.find((s) => s.order === 1)!.assetId, id);
  }
});

test("another owner's, an unconfirmed, an audio or an unknown asset is refused and nothing renders", async () => {
  for (const id of ['theirs', 'pending', 'voice', 'nope']) {
    const { ctrl, created, started } = setup();
    await assert.rejects(ctrl.editScenes(OWNER, 'v1', edit(id)), NotFoundException, id);
    assert.equal(created.length, 0);
    assert.equal(started.length, 0);
  }
});

test('timing: scenes must still add up to the video length; longer narration is fine (the render fits the scene to it)', async () => {
  const { ctrl, created, started } = setup();
  await assert.rejects(
    ctrl.editScenes(OWNER, 'v1', SceneEditSchema.parse({ scenes: [{ order: 1, durationSec: 20 }] })),
    /add up to 24 s, but this video is 8 s/,
  );
  assert.equal(created.length + started.length, 0);
  await ctrl.editScenes(
    OWNER,
    'v1',
    SceneEditSchema.parse({
      scenes: [{ order: 2, narration: 'Far too many words for a four second scene to ever say out loud clearly and calmly at all.' }],
    }),
  );
  assert.equal(started.length, 1, 'wordy narration renders: the scene is lengthened to its recorded words');
  started.length = 0;
  await ctrl.editScenes(
    OWNER,
    'v1',
    SceneEditSchema.parse({
      scenes: [
        { order: 1, durationSec: 4.5 },
        { order: 2, durationSec: 3.5 },
      ],
    }),
  );
  assert.equal(started.length, 1, 'a balanced change renders');
});
