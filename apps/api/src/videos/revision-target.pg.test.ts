/**
 * Re-render on the same revision or as a new one, against a real Postgres: an unapproved revision
 * renders again in place (old output files removed, narration and library media kept); an approved
 * or posted one never changes. Runs only when TEST_DATABASE_URL is set.
 */
import 'reflect-metadata';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaClient } from '@avs/database';
import { RenderOptionsSchema, SceneEditSchema } from '@avs/validation';
import type { Db, JobsService, Storage } from '../common/common';
import { sameRevisionBlocked } from './revision-target';
import { VideosController } from './videos.controller';

const url = process.env.TEST_DATABASE_URL;

test('only an unapproved, unposted, finished revision can render again in place', () => {
  const base = { revision: 2, renderStatus: 'READY', approvals: [], publishJobs: 0 };
  assert.equal(sameRevisionBlocked(base), null);
  assert.equal(sameRevisionBlocked({ ...base, renderStatus: 'FAILED' }), null);
  assert.equal(sameRevisionBlocked({ ...base, approvals: [{ revision: 2, decision: 'REJECTED' }] }), null, 'a rejected one can be fixed in place');
  assert.match(sameRevisionBlocked({ ...base, approvals: [{ revision: 2, decision: 'APPROVED' }] })!, /approved/);
  assert.match(sameRevisionBlocked({ ...base, publishJobs: 1 })!, /posted/);
  assert.match(sameRevisionBlocked({ ...base, renderStatus: 'RENDERING' })!, /still rendering/);
});

describe('same or new revision on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  let owner = '';
  const tag = randomBytes(6).toString('hex');
  let n = 0;
  const deleted: string[][] = [];
  const started: string[] = [];
  let ctrl: VideosController;
  const me = () => ({ id: owner, email: 'x@example.test' });

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    owner = (await db.user.create({ data: { email: `rev-${tag}@example.test`, passwordHash: 'x' } })).id;
    const storage = { client: { deleteKeys: async (_o: string, keys: string[]) => (deleted.push(keys), keys.length) } } as unknown as Storage;
    const jobs = {
      start: async (_u: string, _t: string, _n: string, e: { id: string }) => (started.push(e.id), { jobId: `j${started.length}`, status: 'QUEUED' }),
    } as unknown as JobsService;
    ctrl = new VideosController({ client: db } as unknown as Db, jobs, storage);
  });
  after(async () => {
    await db.user.delete({ where: { id: owner } });
    await db.$disconnect();
  });

  async function rendered() {
    const project = await db.project.create({ data: { ownerId: owner, name: `P-${tag}-${++n}` } });
    const item = await db.contentItem.create({ data: { projectId: project.id, prompt: 'Dogs', status: 'IN_REVIEW' } });
    const script = await db.script.create({ data: { contentItemId: item.id } });
    const content = {
      title: 'Dogs',
      scenes: [{ order: 1, durationSec: 5, narration: 'Dogs are friends.', onScreenText: 'Best friend', mode: 'TEMPLATE_MOTION', claimIds: [] }],
    };
    const version = await db.scriptVersion.create({ data: { scriptId: script.id, version: 1, content } });
    const video = await db.video.create({
      data: {
        scriptVersionId: version.id,
        revision: 1,
        renderStatus: 'READY',
        storageKey: `${owner}/out-${tag}-${n}.mp4`,
        checksum: 'old',
        durationSec: 5,
        outputSettings: { template: 'clean' },
        scenes: { create: [{ order: 1, durationSec: 5, narration: 'Dogs are friends.', onScreenText: 'Best friend', mode: 'TEMPLATE_MOTION', claimIds: [] }] },
      },
      include: { scenes: true },
    });
    const file = (provider: string, type: 'VIDEO' | 'SUBTITLE' | 'AUDIO', ext: string) =>
      db.asset.create({
        data: {
          ownerId: owner,
          projectId: project.id,
          type,
          storageKey: `${owner}/${tag}-${++n}.${ext}`,
          mimeType: 'x/y',
          size: 1,
          checksum: 'c',
          confirmed: true,
          provider,
          generation: { videoId: video.id, revision: 1 },
        },
      });
    const mp4 = await file('ffmpeg', 'VIDEO', 'mp4');
    const vtt = await file('avs', 'SUBTITLE', 'vtt');
    const voice = await file('elevenlabs', 'AUDIO', 'mp3');
    return { version, video, mp4, vtt, voice };
  }

  test('same: the edited scene renders again on the same revision; old output goes, narration stays', async () => {
    const { version, video, mp4, vtt, voice } = await rendered();
    deleted.splice(0);
    const r = await ctrl.editScenes(me(), video.id, SceneEditSchema.parse({ target: 'same', scenes: [{ order: 1, onScreenText: "Man's best friend" }] }));
    assert.equal(r.videoId, video.id);
    assert.equal(r.revision, 1);
    assert.equal(await db.video.count({ where: { scriptVersionId: version.id } }), 1, 'no new revision');
    const after = await db.video.findUniqueOrThrow({ where: { id: video.id }, include: { scenes: true } });
    assert.equal(after.renderStatus, 'QUEUED');
    assert.equal(after.checksum, null);
    assert.equal(after.scenes[0]!.onScreenText, "Man's best friend");
    assert.equal(await db.asset.count({ where: { id: { in: [mp4.id, vtt.id] } } }), 0);
    assert.equal(await db.asset.count({ where: { id: voice.id } }), 1, 'narration is reused, not paid for again');
    assert.deepEqual(deleted.flat().sort(), [mp4.storageKey, vtt.storageKey].sort());
  });

  test('same is refused once approved or posted; new still works and leaves it untouched', async () => {
    const { video } = await rendered();
    await db.approval.create({ data: { videoId: video.id, revision: 1, checksum: 'old', decision: 'APPROVED', reviewerId: owner } });
    await assert.rejects(
      ctrl.editScenes(me(), video.id, SceneEditSchema.parse({ target: 'same', scenes: [{ order: 1, onScreenText: 'x' }] })),
      ConflictException,
    );
    const r = await ctrl.editScenes(me(), video.id, SceneEditSchema.parse({ scenes: [{ order: 1, onScreenText: 'x' }] }));
    assert.equal(r.revision, 2);
    const kept = await db.video.findUniqueOrThrow({ where: { id: video.id }, include: { scenes: true } });
    assert.equal(kept.checksum, 'old');
    assert.equal(kept.scenes[0]!.onScreenText, 'Best friend');
  });

  test('Make the video with same replaces the latest unapproved revision instead of adding one', async () => {
    const { version, video } = await rendered();
    const r = await ctrl.generate(me(), version.id, RenderOptionsSchema.parse({ template: 'kids', target: 'same' }));
    assert.equal(r.videoId, video.id);
    assert.equal(await db.video.count({ where: { scriptVersionId: version.id } }), 1);
    const v = await db.video.findUniqueOrThrow({ where: { id: video.id } });
    assert.equal((v.outputSettings as { template: string }).template, 'kids');
    assert.equal('target' in (v.outputSettings as object), false, 'the choice is not stored as a look setting');
  });

  test('extra formats: asked for on the idea, all required to approve, recorded in the approval, cleared on re-render', async () => {
    const { version, video } = await rendered();
    const sv = await db.scriptVersion.findUniqueOrThrow({ where: { id: version.id }, include: { script: true } });
    await db.contentItem.update({ where: { id: sv.script.contentItemId }, data: { extraFormats: ['square-1080', 'landscape-1080'] } });
    // The render choice falls back to the idea's formats.
    await ctrl.generate(me(), version.id, RenderOptionsSchema.parse({ target: 'same' }));
    const queued = await db.video.findUniqueOrThrow({ where: { id: video.id } });
    assert.deepEqual((queued.outputSettings as { extraFormats: string[] }).extraFormats, ['square-1080', 'landscape-1080']);

    // Rendered with only the square file: approval is refused until every asked-for format exists.
    await db.video.update({ where: { id: video.id }, data: { renderStatus: 'READY', checksum: 'main', storageKey: `${owner}/m-${tag}.mp4` } });
    const fmt = (preset: string, checksum: string) =>
      db.videoFormat.create({
        data: { videoId: video.id, preset, width: 1080, height: 1080, storageKey: `${owner}/${preset}-${tag}.mp4`, checksum, durationSec: 5 },
      });
    await fmt('square-1080', 'sq');
    await assert.rejects(ctrl.approve(me(), video.id, 1, {}), /missing its landscape-1080 file/);
    await fmt('landscape-1080', 'ls');
    const approval = await ctrl.approve(me(), video.id, 1, {});
    assert.deepEqual(approval.formatChecksums, { 'square-1080': 'sq', 'landscape-1080': 'ls' });

    // A new render choice of no formats overrides the idea's; the old format files go.
    const other = await rendered();
    await db.videoFormat.create({
      data: { videoId: other.video.id, preset: 'square-1080', width: 1080, height: 1080, storageKey: `${owner}/o-${tag}.mp4`, checksum: 'o', durationSec: 5 },
    });
    await ctrl.generate(me(), other.version.id, RenderOptionsSchema.parse({ target: 'same', extraFormats: [] }));
    assert.equal(await db.videoFormat.count({ where: { videoId: other.video.id } }), 0);
    const o = await db.video.findUniqueOrThrow({ where: { id: other.video.id } });
    assert.deepEqual((o.outputSettings as { extraFormats: string[] }).extraFormats, []);
  });
});
