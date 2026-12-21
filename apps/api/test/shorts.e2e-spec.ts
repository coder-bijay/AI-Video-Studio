import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Shorts from a finished video (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let itemId: string;
  let videoId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const del = (path: string) => agent.delete(`/api/v1${path}`).set('x-csrf-token', csrf);
  const shorts = () => `/videos/${videoId}/shorts`;
  const file = (key: string) => ({
    ownerId,
    kind: 'VIDEO' as const,
    origin: 'GENERATED' as const,
    status: 'READY' as const,
    storageKey: key,
    mimeType: 'video/mp4',
    title: 'v',
    license: 'test',
    sizeBytes: 10,
  });

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    t.queue.jobs = [];
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
    const project = await t.prisma.project.create({
      data: { ownerId, name: 'P', category: 'ANIMALS_NATURE' },
    });
    itemId = (
      await t.prisma.contentItem.create({
        data: {
          ownerId,
          projectId: project.id,
          title: 'Why cats purr',
          category: 'ANIMALS_NATURE',
          contentType: 'FICTIONAL',
          status: 'APPROVED',
        },
      })
    ).id;
    const script = await t.prisma.script.create({
      data: { ownerId, contentItemId: itemId, language: 'en', latestVersion: 1 },
    });
    const version = await t.prisma.scriptVersion.create({
      data: {
        ownerId,
        scriptId: script.id,
        version: 1,
        language: 'en',
        origin: 'GENERATED',
        content: {},
        contentHash: 'h',
        claimIds: [],
        durationSec: 90,
        notes: [],
      },
    });
    const visual = await t.prisma.asset.create({ data: file('visual') });
    const out = await t.prisma.asset.create({ data: file('main') });
    videoId = (
      await t.prisma.video.create({
        data: {
          ownerId,
          contentItemId: itemId,
          scriptVersionId: version.id,
          revision: 1,
          language: 'en',
          mode: 'TEMPLATE',
          status: 'READY',
          settings: { width: 1080, height: 1920, fps: 30 },
          outputAssetId: out.id,
          checksum: 'a'.repeat(64),
          scenes: {
            // Each scene blends into the next for half a second.
            create: [0, 1, 2].map((i) => ({
              index: i,
              mode: 'TEMPLATE' as const,
              kind: 'POINT',
              transition: 'FADE',
              onScreenText: '',
              narration: 'n',
              motionPrompt: '',
              plannedSec: 30,
              startSec: i * 29.5,
              durationSec: 30,
              visualAssetId: visual.id,
            })),
          },
        },
      })
    ).id;
    await t.prisma.approval.create({
      data: {
        ownerId,
        contentItemId: itemId,
        videoId,
        revision: 1,
        checksum: 'a'.repeat(64),
        decision: 'APPROVED',
        comment: '',
        reviewerId: ownerId,
      },
    });
  });

  it('queues a Short of whole scenes and leaves the approved video alone', async () => {
    const res = await post(shorts(), { fromScene: 1, toScene: 2, title: ' Purr! ' }).expect(202);
    expect(res.body).toMatchObject({
      title: 'Purr!',
      fromScene: 1,
      toScene: 2,
      startSec: 0,
      endSec: 59,
      videoUrl: null,
      job: { status: 'QUEUED', type: 'video.short' },
    });
    expect(t.queue.jobs).toHaveLength(1);
    expect(t.queue.jobs[0]).toMatchObject({
      queue: 'render',
      name: 'video.short',
      payload: { ownerId, data: { shortId: res.body.id } },
    });
    const video = await t.prisma.video.findUniqueOrThrow({
      where: { id: videoId },
      include: { approvals: true, contentItem: true },
    });
    expect(video.checksum).toBe('a'.repeat(64));
    expect(video.approvals[0]?.revokedAt).toBeNull();
    expect(video.contentItem.status).toBe('APPROVED');
  });

  it('refuses scenes that do not fit, do not exist or run backwards', async () => {
    const long = await post(shorts(), { fromScene: 1, toScene: 3 }).expect(422);
    expect(long.body.code).toBe('SHORT_TOO_LONG');
    expect(long.body.message).toContain('89 seconds');
    const missing = await post(shorts(), { fromScene: 3, toScene: 4 }).expect(422);
    expect(missing.body.message).toBe('Choose scenes between 1 and 3');
    await post(shorts(), { fromScene: 2, toScene: 1 }).expect(400);
    await t.prisma.video.update({ where: { id: videoId }, data: { status: 'RENDERING' } });
    await post(shorts(), { fromScene: 1, toScene: 1 }).expect(409);
    expect(t.queue.jobs).toHaveLength(0);
  });

  it('makes one Short when the button is pressed several times at once', async () => {
    const all = await Promise.all(
      [1, 2, 3].map(() => post(shorts(), { fromScene: 1, toScene: 1 })),
    );
    expect(all.map((r) => r.status).sort()).toEqual([202, 409, 409]);
    expect(await t.prisma.videoShort.count()).toBe(1);
  });

  it('lists, stops and deletes Shorts, with their file', async () => {
    const made = (await post(shorts(), { fromScene: 2, toScene: 2 }).expect(202)).body;
    await del(`${shorts()}/${String(made.id)}`).expect(409);
    await post(`/jobs/${String(made.job.id)}/cancel`).expect(200);
    const asset = await t.prisma.asset.create({ data: file('short-file') });
    await t.prisma.videoShort.update({
      where: { id: made.id },
      data: { outputAssetId: asset.id, checksum: 'c' },
    });
    const list = (await agent.get(`/api/v1${shorts()}`).expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0].videoUrl).toContain('short-file');
    await del(`${shorts()}/${String(made.id)}`).expect(204);
    expect(t.storage.deleted).toContain('short-file');
    expect((await t.prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).status).toBe(
      'DELETED',
    );
    expect((await agent.get(`/api/v1${shorts()}`).expect(200)).body).toEqual([]);
  });

  it("answers 404 for another owner's video and Short", async () => {
    const made = (await post(shorts(), { fromScene: 1, toScene: 1 }).expect(202)).body;
    await createUser(t.prisma, 'b@example.com');
    const b = await loginAgent(t.app, 'b@example.com');
    await b.agent.get(`/api/v1${shorts()}`).expect(404);
    await b.agent
      .post(`/api/v1${shorts()}`)
      .set('x-csrf-token', b.csrf)
      .send({ fromScene: 1, toScene: 1 })
      .expect(404);
    await b.agent
      .delete(`/api/v1${shorts()}/${String(made.id)}`)
      .set('x-csrf-token', b.csrf)
      .expect(404);
  });
});
