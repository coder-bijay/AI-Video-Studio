/**
 * Deleting one video against a real Postgres: owner scoping, refusal while work runs, the render
 * files go (MP4, captions, narration, thumbnail), library media and other videos stay.
 * Runs only when TEST_DATABASE_URL is set.
 */
import 'reflect-metadata';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@avs/database';
import type { KeyDeleter } from '../projects/project-deletion';
import { deleteContentItem } from './item-deletion';

const url = process.env.TEST_DATABASE_URL;

describe('video deletion on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  const users: string[] = [];
  const tag = randomBytes(6).toString('hex');
  let n = 0;

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    for (const who of ['a', 'b']) users.push((await db.user.create({ data: { email: `del-${who}-${tag}@example.test`, passwordHash: 'x' } })).id);
  });
  after(async () => {
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  const recorder = () => {
    const calls: string[][] = [];
    const storage: KeyDeleter = { deleteKeys: async (_o, keys) => (calls.push(keys), keys.length) };
    return { storage, calls };
  };
  const asset = (ownerId: string, projectId: string, extra: { generation?: object; type?: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'SUBTITLE' } = {}) =>
    db.asset.create({
      data: {
        ownerId,
        projectId,
        type: extra.type ?? 'IMAGE',
        storageKey: `${ownerId}/${projectId}/${tag}-${++n}`,
        mimeType: 'image/png',
        size: 1,
        checksum: 'c',
        confirmed: true,
        generation: extra.generation ?? {},
      },
    });
  async function videoItem(ownerId: string, projectId: string, sceneAssetId: string | null, renderStatus: 'READY' | 'RENDERING' = 'READY') {
    const item = await db.contentItem.create({ data: { projectId, prompt: 'owls' } });
    const script = await db.script.create({ data: { contentItemId: item.id } });
    const sv = await db.scriptVersion.create({ data: { scriptId: script.id, version: 1, content: {} } });
    const video = await db.video.create({
      data: {
        scriptVersionId: sv.id,
        outputSettings: {},
        renderStatus,
        storageKey: `${ownerId}/${projectId}/${tag}-render-${++n}.mp4`,
        scenes: { create: [{ order: 1, durationSec: 5, narration: 'hi', mode: 'USER_ASSET', claimIds: [], assetId: sceneAssetId }] },
      },
    });
    return { item, video };
  }

  test('the video, its renders and their files go; library photos and the other video stay', async () => {
    const [owner] = users;
    const project = await db.project.create({ data: { ownerId: owner!, name: `P-${tag}` } });
    const photo = await asset(owner!, project.id);
    const keep = await videoItem(owner!, project.id, photo.id);
    const gone = await videoItem(owner!, project.id, photo.id);
    const made = await Promise.all([
      asset(owner!, project.id, { type: 'VIDEO', generation: { videoId: gone.video.id } }),
      asset(owner!, project.id, { type: 'AUDIO', generation: { videoId: gone.video.id, scene: 1 } }),
      asset(owner!, project.id, { generation: { videoId: gone.video.id, kind: 'thumbnail' } }),
    ]);
    await db.generationJob.create({
      data: { ownerId: owner!, type: 'RENDER', entityType: 'Video', entityId: gone.video.id, correlationId: 'c', status: 'COMPLETED' },
    });

    const { storage, calls } = recorder();
    const r = await deleteContentItem(db, storage, owner!, gone.item.id);
    assert.deepEqual(r, { deleted: true, revisions: 1, files: 4 });
    assert.equal(calls.flat().length, 4, 'render MP4 + three made files');
    assert.equal(await db.contentItem.count({ where: { id: gone.item.id } }), 0);
    assert.equal(await db.asset.count({ where: { id: { in: made.map((a) => a.id) } } }), 0);
    assert.equal(await db.generationJob.count({ where: { entityId: gone.video.id } }), 0);
    assert.equal(await db.asset.count({ where: { id: photo.id } }), 1, 'library photo stays');
    assert.equal(await db.video.count({ where: { id: keep.video.id } }), 1, 'the other video stays');
  });

  test('another owner gets 404; a running render is refused and nothing changes', async () => {
    const [owner, other] = users;
    const project = await db.project.create({ data: { ownerId: owner!, name: `Q-${tag}` } });
    const busy = await videoItem(owner!, project.id, null, 'RENDERING');
    const { storage, calls } = recorder();
    await assert.rejects(deleteContentItem(db, storage, other!, busy.item.id), NotFoundException);
    await assert.rejects(deleteContentItem(db, storage, owner!, busy.item.id), ConflictException);
    assert.equal(calls.length, 0);
    assert.equal(await db.contentItem.count({ where: { id: busy.item.id } }), 1);
  });
});
