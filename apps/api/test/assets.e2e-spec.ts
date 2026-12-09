import { EMPTY_SCRIPT_BRIEF, heuristicScript } from '@uvs/ai-core';
import { encodePng, synthWav } from '@uvs/video-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

const PNG = encodePng(6, 10, () => [200, 120, 40]);

describe('Assets and media (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let projectId: string;
  let itemId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const put = (path: string, body: object) =>
    agent.put(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const patch = (path: string, body: object) =>
    agent.patch(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const del = (path: string) => agent.delete(`/api/v1${path}`).set('x-csrf-token', csrf);
  const get = (path: string) => agent.get(`/api/v1${path}`);

  /** Request a signed URL, "upload" the bytes, confirm. */
  async function upload(bytes: Uint8Array, mimeType: string, extra: object = {}) {
    const res = await post('/assets/upload-url', {
      filename: 'photo.png',
      mimeType,
      sizeBytes: bytes.byteLength,
      license: 'My own photo',
      projectId,
      ...extra,
    }).expect(201);
    const asset = res.body.asset as { id: string };
    const key = (await t.prisma.asset.findUniqueOrThrow({ where: { id: asset.id } })).storageKey;
    t.storage.upload(key, bytes, mimeType);
    return {
      id: asset.id,
      key,
      created: res.body,
      confirm: () => post('/assets/confirm', { assetId: asset.id }),
    };
  }

  async function scriptVersion(
    opts: { traceable?: boolean; verificationSnapshotId?: string | null } = {},
  ) {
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
    const script = await t.prisma.script.upsert({
      where: { contentItemId_language: { contentItemId: itemId, language: 'en' } },
      create: { ownerId, contentItemId: itemId, language: 'en', latestVersion: 1 },
      update: { latestVersion: { increment: 1 } },
    });
    return t.prisma.scriptVersion.create({
      data: {
        ownerId,
        scriptId: script.id,
        version: script.latestVersion,
        language: 'en',
        origin: 'GENERATED',
        content,
        contentHash: `h${String(script.latestVersion)}`,
        verificationSnapshotId: opts.verificationSnapshotId ?? null,
        traceable: opts.traceable ?? true,
        claimIds: [],
        durationSec: 30,
        notes: [],
      },
    });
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
    t.storage.objects.clear();
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
    projectId = (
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
  });

  describe('uploads (P08-BE-01, P08-QA-01)', () => {
    it('signs a short-lived upload into a private owner-scoped key, then confirms it', async () => {
      const u = await upload(PNG, 'image/png', { tags: ['Cats', 'cats', 'warm light'] });
      expect(u.key).toMatch(
        new RegExp(`^owners/${ownerId}/projects/${projectId}/uploads/[0-9a-f-]{36}\\.png$`),
      );
      expect(u.created.asset.status).toBe('PENDING_UPLOAD');
      expect(u.created.upload.method).toBe('PUT');
      expect(u.created.upload.url).toContain('ttl=900');
      expect(new Date(u.created.upload.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(
        900_000,
      );
      expect(JSON.stringify(u.created)).not.toMatch(/S3RVER|minioadmin|secret/i);

      const ready = (await u.confirm().expect(200)).body;
      expect(ready).toMatchObject({
        status: 'READY',
        kind: 'IMAGE',
        width: 6,
        height: 10,
        tags: ['cats', 'warm light'],
      });
      expect(ready.checksum).toMatch(/^[0-9a-f]{64}$/);
      expect(ready.previewUrl).toContain('ttl=600');
      expect(ready).not.toHaveProperty('storageKey');
      // Confirming twice is harmless.
      await u.confirm().expect(200);
    });

    it('queues an uploaded video for analysis and can analyse it again (P24-03)', async () => {
      const mp4 = new Uint8Array(64);
      mp4.set([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypisom')]);
      const u = await upload(mp4, 'video/mp4', { filename: 'reference.mp4' });
      const ready = (await u.confirm().expect(200)).body;
      expect(ready.kind).toBe('VIDEO');
      expect(ready.analysis).toEqual({ status: 'PENDING', rhythm: null, error: null });
      const jobs = t.queue.jobs.filter((j) => j.name === 'video.analyse');
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.queue).toBe('video');
      expect(jobs[0]?.payload).toMatchObject({ ownerId, entityId: u.id, data: { assetId: u.id } });

      // The worker's result is shown on the asset.
      const rhythm = {
        durationSec: 6,
        width: 1080,
        height: 1920,
        fps: 30,
        aspect: '9:16',
        cuts: [2, 4],
        shotLengths: [2, 2, 2],
        avgShotSec: 2,
        medianShotSec: 2,
        pace: 'FAST',
        analysedSec: 6,
      };
      await t.prisma.asset.update({
        where: { id: u.id },
        data: { metadata: { rhythmStatus: 'READY', rhythm } },
      });
      expect((await get(`/assets/${u.id}`).expect(200)).body.analysis).toEqual({
        status: 'READY',
        rhythm,
        error: null,
      });

      await post(`/assets/${u.id}/analyse`).expect(202);
      expect(t.queue.jobs.filter((j) => j.name === 'video.analyse')).toHaveLength(2);

      // Images are not videos; a queue outage on upload leaves the video retryable.
      const img = await upload(PNG, 'image/png');
      expect((await img.confirm().expect(200)).body.analysis).toBeNull();
      expect((await post(`/assets/${img.id}/analyse`).expect(409)).body.code).toBe('NOT_A_VIDEO');
      t.queue.failing = true;
      const v2 = await upload(mp4, 'video/mp4', { filename: 'b.mp4' });
      expect((await v2.confirm().expect(200)).body.analysis.status).toBe('FAILED');
      await post(`/assets/${v2.id}/analyse`).expect(503);
      t.queue.failing = false;
    });

    it('rejects files whose bytes do not match the declared type, and deletes them', async () => {
      const fake = new TextEncoder().encode('<svg onload=alert(1)>'.padEnd(64, ' '));
      const u = await upload(fake, 'image/png');
      const res = await u.confirm().expect(422);
      expect(res.body.code).toBe('FILE_TYPE_MISMATCH');
      expect(t.storage.deleted).toContain(u.key);
      expect((await t.prisma.asset.findUniqueOrThrow({ where: { id: u.id } })).status).toBe(
        'FAILED',
      );
      await u.confirm().expect(409);
    });

    it('rejects a different size than declared, oversize and unsupported types', async () => {
      const res = await post('/assets/upload-url', {
        filename: 'x.png',
        mimeType: 'image/png',
        sizeBytes: 10,
        license: 'mine',
      }).expect(201);
      const key = (await t.prisma.asset.findUniqueOrThrow({ where: { id: res.body.asset.id } }))
        .storageKey;
      t.storage.upload(key, PNG, 'image/png');
      expect(
        (await post('/assets/confirm', { assetId: res.body.asset.id }).expect(422)).body.code,
      ).toBe('FILE_SIZE_MISMATCH');
      const big = await post('/assets/upload-url', {
        filename: 'x.png',
        mimeType: 'image/png',
        sizeBytes: 21 * 1024 * 1024,
        license: 'mine',
      }).expect(422);
      expect(big.body.code).toBe('FILE_TOO_LARGE');
      for (const mimeType of ['image/svg+xml', 'text/html', 'application/x-msdownload'])
        await post('/assets/upload-url', {
          filename: 'x',
          mimeType,
          sizeBytes: 5,
          license: 'mine',
        }).expect(400);
      await post('/assets/upload-url', {
        filename: '../../etc/passwd',
        mimeType: 'image/png',
        sizeBytes: 5,
        license: 'm',
      }).expect(400);
    });

    it('refuses to confirm before the file arrives', async () => {
      const res = await post('/assets/upload-url', {
        filename: 'x.png',
        mimeType: 'image/png',
        sizeBytes: 5,
        license: 'mine',
      });
      expect(
        (await post('/assets/confirm', { assetId: res.body.asset.id }).expect(409)).body.code,
      ).toBe('UPLOAD_MISSING');
    });
  });

  describe('library (P08-FE-02, AC-08.3)', () => {
    it('lists, filters, tags and deletes owned assets only', async () => {
      const a = await upload(PNG, 'image/png', { title: 'Orange cat', tags: ['cats'] });
      await a.confirm().expect(200);
      const wav = synthWav(1);
      const b = await upload(wav, 'audio/wav', { filename: 'intro.wav', title: 'Intro music' });
      expect((await b.confirm().expect(200)).body.durationSec).toBeCloseTo(1, 1);

      expect((await get('/assets').expect(200)).body.total).toBe(2);
      expect((await get('/assets?kind=AUDIO').expect(200)).body.items[0].title).toBe('Intro music');
      expect(
        (await get('/assets?tag=cats').expect(200)).body.items.map((x: { id: string }) => x.id),
      ).toEqual([a.id]);
      expect((await get('/assets?q=orange').expect(200)).body.total).toBe(1);

      const updated = (
        await patch(`/assets/${a.id}`, { tags: ['cats', 'hero'], title: 'Hero cat' }).expect(200)
      ).body;
      expect(updated.tags).toEqual(['cats', 'hero']);
      await patch(`/assets/${a.id}`, { storageKey: 'owners/x' }).expect(400);

      const detail = (await get(`/assets/${a.id}`).expect(200)).body;
      expect(detail.provenance.license).toBe('My own photo');
      expect(detail.downloadUrl).toContain('ttl=600');

      // Another user sees nothing and cannot touch it.
      await createUser(t.prisma, 'other@example.com');
      const other = await loginAgent(t.app, 'other@example.com');
      expect((await other.agent.get('/api/v1/assets').expect(200)).body.total).toBe(0);
      await other.agent.get(`/api/v1/assets/${a.id}`).expect(404);
      await other.agent
        .delete(`/api/v1/assets/${a.id}`)
        .set('x-csrf-token', other.csrf)
        .expect(404);
      await other.agent
        .post('/api/v1/assets/confirm')
        .set('x-csrf-token', other.csrf)
        .send({ assetId: a.id })
        .expect(404);

      await del(`/assets/${b.id}`).expect(204);
      expect(t.storage.deleted).toContain(b.key);
      expect((await get('/assets').expect(200)).body.total).toBe(1);
      await get(`/assets/${b.id}`).expect(404);
    });
  });

  describe('media generation and selection (AC-08.1)', () => {
    it('lists voices without exposing provider secrets', async () => {
      const res = (await get('/voices').expect(200)).body;
      expect(res.provider).toBe('mock');
      expect(res.voices.map((v: { id: string }) => v.id)).toContain('mock-narrator');
    });

    it('queues media for a traceable version with the payload the worker expects', async () => {
      const v = await scriptVersion();
      const res = await post(`/script-versions/${v.id}/media/generate`, {
        voiceId: 'mock-narrator',
        pronunciations: [{ term: 'NASA', say: 'nassa' }],
      }).expect(202);
      expect(res.body.job.status).toBe('QUEUED');
      expect(t.queue.jobs).toHaveLength(1);
      const job = t.queue.jobs[0];
      expect([job?.queue, job?.name]).toEqual(['video', 'video.media']);
      expect((job?.payload as { data: unknown }).data).toEqual({
        scriptVersionId: v.id,
        voiceId: 'mock-narrator',
        speed: 1,
        pronunciations: [{ term: 'NASA', say: 'nassa' }],
        include: { voice: true, images: true, subtitles: true },
        regenerate: false,
      });
      expect(
        (
          await post(`/script-versions/${v.id}/media/generate`, {
            voiceId: 'mock-narrator',
          }).expect(409)
        ).body.code,
      ).toBe('MEDIA_IN_PROGRESS');
      const plan = (await get(`/script-versions/${v.id}/media`).expect(200)).body;
      expect(plan.job.status).toBe('QUEUED');
      expect(plan.scenes.length).toBeGreaterThan(2);
      expect(plan.scenes[0]).toMatchObject({ index: 0, voice: null, visual: null });
    });

    it('refuses versions with blocking issues, unknown voices and unverified factual scripts', async () => {
      const bad = await scriptVersion({ traceable: false });
      expect(
        (
          await post(`/script-versions/${bad.id}/media/generate`, {
            voiceId: 'mock-narrator',
          }).expect(422)
        ).body.code,
      ).toBe('SCRIPT_NOT_TRACEABLE');
      const ok = await scriptVersion();
      expect(
        (await post(`/script-versions/${ok.id}/media/generate`, { voiceId: 'nobody' }).expect(422))
          .body.code,
      ).toBe('UNKNOWN_VOICE');
      await t.prisma.contentItem.update({
        where: { id: itemId },
        data: { contentType: 'FACTUAL' },
      });
      expect(
        (
          await post(`/script-versions/${ok.id}/media/generate`, {
            voiceId: 'mock-narrator',
          }).expect(422)
        ).body.code,
      ).toBe('SCRIPT_NOT_VERIFIED');
      // A factual script whose verification is no longer current is blocked by the server-side gate.
      const stale = await scriptVersion({
        verificationSnapshotId: '00000000-0000-4000-8000-000000000000',
      });
      expect(
        (
          await post(`/script-versions/${stale.id}/media/generate`, {
            voiceId: 'mock-narrator',
          }).expect(422)
        ).body.code,
      ).toBe('VERIFICATION_GATE_BLOCKED');
      expect(t.queue.jobs).toHaveLength(0);
    });

    it('reuses a library asset in a scene and protects assets that are in use', async () => {
      const v = await scriptVersion();
      const img = await upload(PNG, 'image/png');
      await img.confirm().expect(200);
      const plan = (
        await put(`/script-versions/${v.id}/media/1/VISUAL`, { assetId: img.id }).expect(200)
      ).body;
      expect(plan.scenes[1].visual.id).toBe(img.id);
      expect(plan.scenes[1].visual.previewUrl).toContain('ttl=600');

      expect(
        (await put(`/script-versions/${v.id}/media/1/VOICE`, { assetId: img.id }).expect(422)).body
          .code,
      ).toBe('WRONG_ASSET_KIND');
      expect(
        (await put(`/script-versions/${v.id}/media/99/VISUAL`, { assetId: img.id }).expect(400))
          .body.code,
      ).toBeDefined();
      expect(
        (await put(`/script-versions/${v.id}/media/20/VISUAL`, { assetId: img.id }).expect(422))
          .body.code,
      ).toBe('INVALID_SCENE');
      await put(`/script-versions/${v.id}/media/1/MUSIC`, { assetId: img.id }).expect(400);

      expect((await del(`/assets/${img.id}`).expect(409)).body.code).toBe('ASSET_IN_USE');
      expect((await get(`/assets/${img.id}`).expect(200)).body.usedBy).toEqual([
        { scriptVersionId: v.id, sceneIndex: 1, role: 'VISUAL' },
      ]);
    });
  });
});
