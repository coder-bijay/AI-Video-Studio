/**
 * Permanent project deletion against a real Postgres: name confirmation, owner scoping, refusal
 * while work is running, files before rows, and media another project still uses is kept.
 * Runs only when TEST_DATABASE_URL is set.
 */
import 'reflect-metadata';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@avs/database';
import { deleteProject, type KeyDeleter } from './project-deletion';

const url = process.env.TEST_DATABASE_URL;

describe('project deletion on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  const users: { id: string }[] = [];
  const tag = randomBytes(6).toString('hex');
  let n = 0;

  const recorder = () => {
    const calls: { ownerId: string; keys: string[] }[] = [];
    const storage: KeyDeleter = { deleteKeys: async (ownerId, keys) => (calls.push({ ownerId, keys }), keys.length) };
    return { storage, calls };
  };
  const asset = (ownerId: string, projectId: string | null) =>
    db.asset.create({
      data: {
        ownerId,
        projectId,
        type: 'IMAGE',
        storageKey: `${ownerId}/${projectId ?? 'none'}/${tag}-${++n}.png`,
        mimeType: 'image/png',
        size: 1,
        checksum: 'c',
        confirmed: true,
      },
    });
  /** A project with one video idea, a script, a READY render and its scenes. */
  async function project(ownerId: string, name: string, sceneAssetIds: (string | null)[] = [], renderStatus: 'READY' | 'RENDERING' = 'READY') {
    const p = await db.project.create({ data: { ownerId, name } });
    const item = await db.contentItem.create({ data: { projectId: p.id, prompt: 'lions' } });
    const script = await db.script.create({ data: { contentItemId: item.id } });
    const sv = await db.scriptVersion.create({ data: { scriptId: script.id, version: 1, content: {} } });
    const video = await db.video.create({
      data: {
        scriptVersionId: sv.id,
        outputSettings: {},
        renderStatus,
        storageKey: `${ownerId}/${p.id}/${tag}-${++n}.mp4`,
        scenes: { create: sceneAssetIds.map((assetId, order) => ({ order, durationSec: 3, narration: 'x', assetId })) },
      },
    });
    return { p, item, video };
  }

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    for (const who of ['a', 'b']) users.push(await db.user.create({ data: { email: `projdel-${who}-${tag}@example.test`, passwordHash: 'x' } }));
  });

  after(async () => {
    if (!db) return;
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await db.$disconnect();
  });

  test('deletes the project, its videos, its own files and job history; shared media is kept', async () => {
    const [a] = users;
    const target = await project(a!.id, 'Lions');
    const ownImg = await asset(a!.id, target.p.id);
    const sharedImg = await asset(a!.id, target.p.id);
    const attachedImg = await asset(a!.id, target.p.id);
    await db.videoScene.create({ data: { videoId: target.video.id, order: 9, durationSec: 2, narration: 'y', assetId: ownImg.id } });
    // Another project's video uses sharedImg; another idea has attachedImg attached.
    const other = await project(a!.id, 'Tigers', [sharedImg.id]);
    await db.contentItem.update({ where: { id: other.item.id }, data: { mediaAssetIds: [attachedImg.id] } });
    await db.generationJob.create({ data: { ownerId: a!.id, type: 'RENDER', entityType: 'Video', entityId: target.video.id, correlationId: 'c' } });
    const keepJob = await db.generationJob.create({
      data: { ownerId: a!.id, type: 'RENDER', entityType: 'Video', entityId: other.video.id, correlationId: 'c' },
    });

    const { storage, calls } = recorder();
    const r = await deleteProject(db, storage, a!.id, target.p.id, '  Lions ');
    assert.deepEqual(r, { deleted: true, videos: 1, files: 2, keptMedia: 2 });
    assert.deepEqual(calls[0]!.keys.sort(), [ownImg.storageKey, target.video.storageKey!].sort());
    assert.equal(calls[0]!.ownerId, a!.id);

    assert.equal(await db.project.count({ where: { id: target.p.id } }), 0);
    assert.equal(await db.video.count({ where: { id: target.video.id } }), 0);
    assert.equal(await db.asset.count({ where: { id: ownImg.id } }), 0);
    for (const kept of [sharedImg, attachedImg]) assert.equal((await db.asset.findUniqueOrThrow({ where: { id: kept.id } })).projectId, null);
    assert.equal(await db.generationJob.count({ where: { entityId: target.video.id } }), 0);
    assert.equal(await db.generationJob.count({ where: { id: keepJob.id } }), 1);
    assert.equal(await db.project.count({ where: { id: other.p.id } }), 1);
    assert.equal(await db.auditEvent.count({ where: { entityId: target.p.id, action: 'deleted' } }), 1);
  });

  test('a wrong name, or another owner, deletes nothing', async () => {
    const [a, b] = users;
    const { p } = await project(a!.id, 'Volcanoes');
    const { storage, calls } = recorder();
    await assert.rejects(deleteProject(db, storage, a!.id, p.id, 'volcanoes'), BadRequestException);
    await assert.rejects(deleteProject(db, storage, b!.id, p.id, 'Volcanoes'), NotFoundException);
    await assert.rejects(deleteProject(db, storage, a!.id, 'missing', 'Volcanoes'), NotFoundException);
    assert.equal(calls.length, 0);
    assert.equal(await db.project.count({ where: { id: p.id } }), 1);
  });

  test('refused while a render or an upload is running', async () => {
    const [a] = users;
    const busy = await project(a!.id, 'Busy', [], 'RENDERING');
    const { storage, calls } = recorder();
    await assert.rejects(deleteProject(db, storage, a!.id, busy.p.id, 'Busy'), (e: unknown) => e instanceof ConflictException && /being made/.test(e.message));

    const posting = await project(a!.id, 'Posting');
    const acct = await db.socialAccount.create({
      data: { ownerId: a!.id, platform: 'YOUTUBE', remoteAccountId: `${tag}-yt`, displayName: 'yt', accessTokenEnc: 'x' },
    });
    await db.publishJob.create({
      data: {
        videoId: posting.video.id,
        socialAccountId: acct.id,
        platform: 'YOUTUBE',
        revision: 1,
        idempotencyKey: `${tag}-k`,
        title: 't',
        description: '',
        status: 'UPLOADING',
      },
    });
    await assert.rejects(
      deleteProject(db, storage, a!.id, posting.p.id, 'Posting'),
      (e: unknown) => e instanceof ConflictException && /being posted/.test(e.message),
    );
    assert.equal(calls.length, 0);
  });

  test('if storage fails, the database is left untouched so it can be retried', async () => {
    const [a] = users;
    const { p, video } = await project(a!.id, 'Retry');
    const failing: KeyDeleter = { deleteKeys: async () => Promise.reject(new Error('Could not delete 1 file(s)')) };
    await assert.rejects(deleteProject(db, failing, a!.id, p.id, 'Retry'), /Could not delete/);
    assert.equal(await db.video.count({ where: { id: video.id } }), 1);
    const r = await deleteProject(db, recorder().storage, a!.id, p.id, 'Retry');
    assert.equal(r.deleted, true);
  });
});
