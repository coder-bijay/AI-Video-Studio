import { createHash } from 'node:crypto';
import { EMPTY_SCRIPT_BRIEF, heuristicScript } from '@uvs/ai-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Review and exact-revision approval (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let itemId: string;
  let versionId: string;
  let sceneCount: number;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);

  async function asset(kind: 'IMAGE' | 'AUDIO' | 'VIDEO') {
    return t.prisma.asset.create({
      data: {
        ownerId,
        kind,
        origin: 'GENERATED',
        status: 'READY',
        storageKey: `owners/${ownerId}/${kind}/${String(Math.random())}`,
        mimeType: kind === 'IMAGE' ? 'image/png' : kind === 'AUDIO' ? 'audio/wav' : 'video/mp4',
        title: kind,
        license: 'test',
        durationSec: kind === 'IMAGE' ? null : 2,
      },
    });
  }
  async function select(
    scene: number,
    role: 'VISUAL' | 'VOICE',
    kind: 'IMAGE' | 'AUDIO' | 'VIDEO',
  ) {
    const a = await asset(kind);
    await t.prisma.mediaSelection.upsert({
      where: {
        scriptVersionId_sceneIndex_role: { scriptVersionId: versionId, sceneIndex: scene, role },
      },
      create: { ownerId, scriptVersionId: versionId, sceneIndex: scene, role, assetId: a.id },
      update: { assetId: a.id },
    });
    return a;
  }
  async function allMedia() {
    for (let i = 0; i < sceneCount; i++) {
      await select(i, 'VISUAL', 'IMAGE');
      await select(i, 'VOICE', 'AUDIO');
    }
  }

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
    const projectId = (
      await post('/projects', { name: 'Cat Facts', category: 'ANIMALS_NATURE' }).expect(201)
    ).body.id;
    itemId = (
      await post(`/projects/${projectId}/content-items`, {
        title: 'Why cats purr',
        factCheck: true,
      }).expect(201)
    ).body.id;
    await t.prisma.contentItem.update({
      where: { id: itemId },
      data: { contentType: 'FICTIONAL' },
    });
    const content = heuristicScript({
      language: 'en',
      mode: 'IDEA',
      brief: EMPTY_SCRIPT_BRIEF,
      assets: [],
      item: {
        title: 'Why cats purr',
        topic: 'purring',
        prompt: '',
        contentType: 'FICTIONAL',
        category: 'ANIMALS_NATURE',
        riskLevel: 'LOW',
      },
      rules: {
        safety: {},
        style: { tone: '', readingLevel: '', callToAction: '' },
        disclosure: { aiGeneratedLabel: true },
      },
      defaults: { channelName: 'Cat Facts', durationSec: 30, visualStyle: 'watercolor', tone: '' },
      audience: null,
      template: { customInstructions: '' },
      claims: [],
      instructions: '',
      references: {
        contextSnapshotId: null,
        researchSnapshotId: null,
        verificationSnapshotId: null,
      },
    });
    sceneCount = content.scenes.length;
    const script = await t.prisma.script.create({
      data: { ownerId, contentItemId: itemId, language: 'en', latestVersion: 1 },
    });
    versionId = (
      await t.prisma.scriptVersion.create({
        data: {
          ownerId,
          scriptId: script.id,
          version: 1,
          language: 'en',
          origin: 'GENERATED',
          content,
          contentHash: 'h',
          claimIds: [],
          durationSec: 30,
          notes: [],
        },
      })
    ).id;
  });

  /** What the render worker does on success: store the MP4 and record its checksum. */
  async function finish(videoId: string, content = `mp4 ${videoId}`) {
    const body = new TextEncoder().encode(content);
    const checksum = createHash('sha256').update(body).digest('hex');
    const key = `owners/${ownerId}/VIDEO/${videoId}.mp4`;
    t.storage.objects.set(key, { body, contentType: 'video/mp4' });
    const out = await t.prisma.asset.create({
      data: {
        ownerId,
        kind: 'VIDEO',
        origin: 'GENERATED',
        status: 'READY',
        storageKey: key,
        mimeType: 'video/mp4',
        title: 'render',
        license: 'test',
        checksum,
      },
    });
    await t.prisma.video.update({
      where: { id: videoId },
      data: {
        status: 'READY',
        outputAssetId: out.id,
        checksum,
        validation: { passed: true, checks: [] },
      },
    });
    await t.prisma.contentItem.update({ where: { id: itemId }, data: { status: 'IN_REVIEW' } });
    return { checksum, key };
  }
  async function render() {
    return (await post(`/script-versions/${versionId}/videos`).expect(202)).body.video as {
      id: string;
      revision: number;
    };
  }
  const itemStatus = async () =>
    (await t.prisma.contentItem.findUniqueOrThrow({ where: { id: itemId } })).status;
  const approve = (id: string, revision: number, checksum: string, comment = '') =>
    post(`/videos/${id}/revisions/${String(revision)}/approve`, { checksum, comment });
  const reject = (id: string, revision: number, checksum: string, comment: string) =>
    post(`/videos/${id}/revisions/${String(revision)}/reject`, { checksum, comment });
  const publishability = async (id: string, revision: number) =>
    (await get(`/videos/${id}/revisions/${String(revision)}/publishability`).expect(200)).body as {
      publishable: boolean;
      code: string | null;
    };

  it('binds approval to revision N and its checksum; rendering N+1 leaves N+1 unapproved (P10-QA-01, AC-10.2/3)', async () => {
    await allMedia();
    const r1 = await render();
    const { checksum: c1 } = await finish(r1.id);
    expect((await get(`/videos/${r1.id}/approval`).expect(200)).body.state).toBe('PENDING');
    expect((await publishability(r1.id, 1)).code).toBe('NOT_APPROVED');

    const a1 = (await approve(r1.id, 1, c1, 'Looks good').expect(201)).body;
    expect(a1).toMatchObject({
      revision: 1,
      checksum: c1,
      decision: 'APPROVED',
      comment: 'Looks good',
    });
    expect(await itemStatus()).toBe('APPROVED');
    expect(await publishability(r1.id, 1)).toMatchObject({ publishable: true });
    expect((await approve(r1.id, 1, c1).expect(409)).body.code).toBe('ALREADY_APPROVED');

    // A new render withdraws the old approval at once; it never moves to the new revision.
    const r2 = await render();
    expect(r2.revision).toBe(2);
    expect(await itemStatus()).toBe('PRODUCING');
    const revoked = await t.prisma.approval.findUniqueOrThrow({ where: { id: a1.id } });
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.supersededByRevision).toBe(2);
    expect((await publishability(r1.id, 1)).code).toBe('APPROVAL_STALE');

    const { checksum: c2 } = await finish(r2.id);
    const list = (await get(`/content-items/${itemId}/videos`).expect(200)).body as {
      revision: number;
      review: { state: string };
    }[];
    expect(list.map((v) => [v.revision, v.review.state])).toEqual([
      [2, 'PENDING'],
      [1, 'SUPERSEDED'],
    ]);
    expect((await publishability(r2.id, 2)).code).toBe('NOT_APPROVED');
    expect((await approve(r1.id, 1, c1).expect(409)).body.code).toBe('REVISION_SUPERSEDED');
    // The reviewer must name the file they watched.
    expect((await approve(r2.id, 2, c1).expect(409)).body.code).toBe('CHECKSUM_MISMATCH');
    expect((await approve(r2.id, 1, c2).expect(409)).body.code).toBe('REVISION_MISMATCH');
    await approve(r2.id, 2, 'not-a-checksum').expect(400);

    await approve(r2.id, 2, c2).expect(201);
    expect((await get(`/videos/${r2.id}`).expect(200)).body.review.state).toBe('APPROVED');
    expect(await publishability(r2.id, 2)).toMatchObject({ publishable: true });
  });

  it('records rejections with a comment, and lets a failed render leave the last revision reviewable (P10-QA-02)', async () => {
    await allMedia();
    const r1 = await render();
    const { checksum } = await finish(r1.id);
    await reject(r1.id, 1, checksum, '').expect(400);
    const rej = (await reject(r1.id, 1, checksum, 'Scene 2 caption is cut off').expect(201)).body;
    expect(rej.decision).toBe('REJECTED');
    expect(await itemStatus()).toBe('DRAFT');
    expect((await get(`/videos/${r1.id}/approval`).expect(200)).body.state).toBe('REJECTED');

    // Changed their mind: approve, then reject again, which withdraws the approval.
    const ok = (await approve(r1.id, 1, checksum).expect(201)).body;
    await reject(r1.id, 1, checksum, 'Actually the music is too loud').expect(201);
    expect(
      (await t.prisma.approval.findUniqueOrThrow({ where: { id: ok.id } })).revokedAt,
    ).not.toBeNull();
    expect((await publishability(r1.id, 1)).code).toBe('APPROVAL_STALE');

    // Regenerate: revision 2 fails, so revision 1 is still the one to review and can be approved again.
    await approve(r1.id, 1, checksum).expect(201);
    const r2 = await render();
    await t.prisma.video.update({ where: { id: r2.id }, data: { status: 'FAILED' } });
    const state = (await get(`/videos/${r1.id}/approval`).expect(200)).body;
    expect(state.state).toBe('PENDING'); // the earlier approval was withdrawn when r2 was requested
    await approve(r1.id, 1, checksum).expect(201);

    const history = (await get(`/content-items/${itemId}/approvals`).expect(200)).body as {
      decision: string;
      revokedAt: string | null;
    }[];
    expect(history.map((h) => [h.decision, !!h.revokedAt])).toEqual([
      ['APPROVED', false],
      ['APPROVED', true],
      ['REJECTED', false],
      ['APPROVED', true],
      ['REJECTED', false],
    ]);
  });

  it('the publishing guard rejects unapproved, stale, mismatched and altered revisions (P10-QA-03, AC-10.4)', async () => {
    const guard = t.app.get(ApprovalsService);
    await allMedia();
    const r1 = await render();
    await expect(guard.assertPublishable(ownerId, r1.id, 1)).rejects.toMatchObject({
      response: { code: 'NOT_APPROVED' },
    });
    expect((await approve(r1.id, 1, 'a'.repeat(64)).expect(409)).body.code).toBe('VIDEO_NOT_READY');
    const { checksum, key } = await finish(r1.id);
    await approve(r1.id, 1, checksum).expect(201);
    await expect(guard.assertPublishable(ownerId, r1.id, 1, checksum)).resolves.toMatchObject({
      approval: { revision: 1, checksum },
    });
    await expect(guard.assertPublishable(ownerId, r1.id, 2)).rejects.toMatchObject({
      response: { code: 'REVISION_MISMATCH' },
    });
    await expect(guard.assertPublishable(ownerId, r1.id, 1, 'b'.repeat(64))).rejects.toMatchObject({
      response: { code: 'CHECKSUM_MISMATCH' },
    });
    // The stored file was swapped after approval.
    t.storage.objects.set(key, {
      body: new TextEncoder().encode('other'),
      contentType: 'video/mp4',
    });
    await expect(guard.assertPublishable(ownerId, r1.id, 1, checksum)).rejects.toMatchObject({
      response: { code: 'OUTPUT_TAMPERED' },
    });
    // Another owner cannot even see it.
    const other = await createUser(t.prisma, 'other@example.com');
    await expect(guard.assertPublishable(other.id, r1.id, 1)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('approves every format of a revision together and guards each file (Phase 22)', async () => {
    const guard = t.app.get(ApprovalsService);
    await allMedia();
    const r1 = (
      await post(`/script-versions/${versionId}/videos`, {
        extraOutputs: ['landscape-1080'],
      }).expect(202)
    ).body.video as { id: string; revision: number };
    const { checksum } = await finish(r1.id);
    // The 16:9 file has not been made yet: nothing can be approved.
    expect((await approve(r1.id, 1, checksum).expect(409)).body.code).toBe('VIDEO_NOT_READY');

    const body = new TextEncoder().encode(`mp4 16:9 ${r1.id}`);
    const wide = createHash('sha256').update(body).digest('hex');
    const key = `owners/${ownerId}/VIDEO/${r1.id}-landscape.mp4`;
    t.storage.objects.set(key, { body, contentType: 'video/mp4' });
    const out = await t.prisma.asset.create({
      data: {
        ownerId,
        kind: 'VIDEO',
        origin: 'GENERATED',
        status: 'READY',
        storageKey: key,
        mimeType: 'video/mp4',
        title: 'render 16:9',
        license: 'test',
        checksum: wide,
      },
    });
    await t.prisma.videoFormat.create({
      data: {
        ownerId,
        videoId: r1.id,
        preset: 'landscape-1080',
        width: 1920,
        height: 1080,
        outputAssetId: out.id,
        checksum: wide,
        durationSec: 10,
        sizeBytes: body.byteLength,
        validation: { passed: true, checks: [] },
      },
    });
    const listed = (await get(`/videos/${r1.id}`).expect(200)).body as {
      formats: { preset: string; checksum: string; downloadUrl: string | null }[];
    };
    expect(listed.formats).toEqual([
      expect.objectContaining({ preset: 'landscape-1080', checksum: wide }),
    ]);
    expect(listed.formats[0]?.downloadUrl).toBeTruthy();

    // One decision covers both files, each by its own checksum.
    const a = (await approve(r1.id, 1, checksum).expect(201)).body;
    expect(a.formatChecksums).toEqual({ 'portrait-1080': checksum, 'landscape-1080': wide });
    await expect(
      guard.assertPublishable(ownerId, r1.id, 1, checksum, 'landscape-1080'),
    ).resolves.toMatchObject({ format: { preset: 'landscape-1080', checksum: wide } });
    await expect(
      guard.assertPublishable(ownerId, r1.id, 1, checksum, 'square-1080'),
    ).rejects.toMatchObject({ response: { code: 'FORMAT_NOT_FOUND' } });
    // Swapping the 16:9 file blocks publishing the revision in any format.
    t.storage.objects.set(key, {
      body: new TextEncoder().encode('other'),
      contentType: 'video/mp4',
    });
    await expect(guard.assertPublishable(ownerId, r1.id, 1, checksum)).rejects.toMatchObject({
      response: { code: 'OUTPUT_TAMPERED' },
    });
  });

  it('applies the verification gate again at approval time and hides other owners’ reviews', async () => {
    await allMedia();
    const r1 = await render();
    const { checksum } = await finish(r1.id);
    // The item became factual: its script was not written from verified claims, so it cannot be approved.
    await t.prisma.contentItem.update({ where: { id: itemId }, data: { contentType: 'FACTUAL' } });
    expect((await approve(r1.id, 1, checksum).expect(422)).body.code).toBe('SCRIPT_NOT_VERIFIED');
    await t.prisma.contentItem.update({
      where: { id: itemId },
      data: { contentType: 'FICTIONAL' },
    });

    await createUser(t.prisma, 'other@example.com');
    const o = await loginAgent(t.app, 'other@example.com');
    await o.agent
      .post(`/api/v1/videos/${r1.id}/revisions/1/approve`)
      .set('x-csrf-token', o.csrf)
      .send({ checksum })
      .expect(404);
    await o.agent.get(`/api/v1/videos/${r1.id}/approval`).expect(404);
    await o.agent.get(`/api/v1/content-items/${itemId}/approvals`).expect(404);
    expect(await t.prisma.approval.count()).toBe(0);
  });
});
