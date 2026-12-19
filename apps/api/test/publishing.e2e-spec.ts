import { createHash } from 'node:crypto';
import { EMPTY_SCRIPT_BRIEF, heuristicScript } from '@uvs/ai-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Publishing (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let itemId: string;
  let projectId: string;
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
    projectId = (
      await post('/projects', { name: 'Cat Facts', category: 'ANIMALS_NATURE' }).expect(201)
    ).body.id;
    itemId = (
      await post(`/projects/${projectId}/content-items`, { title: 'Why cats purr' }).expect(201)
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

  /** Connects a stand-in account through the real OAuth endpoints, from the video's project. */
  async function account(platform: 'youtube' | 'instagram' | 'tiktok', code?: string) {
    const { authorizeUrl } = (
      await post(`/projects/${projectId}/social-accounts/${platform}/connect`).expect(200)
    ).body as {
      authorizeUrl: string;
    };
    const u = new URL(authorizeUrl);
    const a = (
      await post(`/social-accounts/${platform}/callback`, {
        state: u.searchParams.get('state'),
        code: code ?? u.searchParams.get('code'),
      }).expect(201)
    ).body as { id: string };
    return a.id;
  }

  /** An approved, rendered revision ready to publish. */
  async function approvedVideo() {
    await allMedia();
    const v = await render();
    const { checksum } = await finish(v.id);
    await t.prisma.video.update({
      where: { id: v.id },
      data: { durationSec: 45, sizeBytes: 20_000_000 },
    });
    await approve(v.id, v.revision, checksum).expect(201);
    return { ...v, checksum };
  }

  let yt: string;
  let ig: string;
  let tt: string;
  const dests = () => [
    {
      socialAccountId: yt,
      title: 'Why cats purr',
      caption: 'Cats purr.',
      hashtags: ['cats'],
      privacy: 'public',
    },
    { socialAccountId: ig, caption: 'Cats purr.', hashtags: ['#cats', 'science'] },
    { socialAccountId: tt, caption: 'Cats purr.', privacy: 'SELF_ONLY', coverTimeSec: 2 },
  ];
  const key = () => crypto.randomUUID();
  type Job = {
    id: string;
    platform: string;
    status: string;
    scheduledAt: string | null;
    scheduledLocal: string | null;
  };

  beforeEach(async () => {
    yt = await account('youtube');
    ig = await account('instagram');
    tt = await account('tiktok');
  });

  it('refuses unapproved, stale and mismatched revisions and needs confirmation (P12-QA-01, AC-12.1/2)', async () => {
    await allMedia();
    const r1 = await render();
    const { checksum } = await finish(r1.id);
    const body = {
      revision: 1,
      checksum,
      confirm: true,
      idempotencyKey: key(),
      destinations: dests(),
    };
    expect((await post(`/videos/${r1.id}/publish`, body).expect(409)).body.code).toBe(
      'NOT_APPROVED',
    );
    await approve(r1.id, 1, checksum).expect(201);
    await post(`/videos/${r1.id}/publish`, { ...body, confirm: false }).expect(400);
    const { confirm: _c, ...noConfirm } = body;
    await post(`/videos/${r1.id}/publish`, noConfirm).expect(400);
    expect(
      (await post(`/videos/${r1.id}/publish`, { ...body, checksum: 'f'.repeat(64) }).expect(409))
        .body.code,
    ).toBe('CHECKSUM_MISMATCH');
    expect(
      (await post(`/videos/${r1.id}/publish`, { ...body, revision: 2 }).expect(409)).body.code,
    ).toBe('REVISION_MISMATCH');
    // A newer render makes revision 1 stale.
    await render();
    expect((await post(`/videos/${r1.id}/publish`, body).expect(409)).body.code).toBe(
      'APPROVAL_STALE',
    );
    expect(await t.prisma.publishJob.count()).toBe(0);
    expect(t.queue.jobs.filter((j) => j.queue === 'publishing')).toHaveLength(0);
  });

  it('creates one job per destination, queues ids only, and never duplicates (P12-QA-02, AC-12.3/4)', async () => {
    const v = await approvedVideo();
    const idem = key();
    const body = {
      revision: v.revision,
      checksum: v.checksum,
      confirm: true,
      idempotencyKey: idem,
      destinations: dests(),
    };
    const res = (await post(`/videos/${v.id}/publish`, body).expect(202)).body as {
      jobs: Job[];
      replayed: boolean;
    };
    expect(res.replayed).toBe(false);
    expect(res.jobs.map((j) => [j.platform, j.status])).toEqual([
      ['YOUTUBE', 'QUEUED'],
      ['INSTAGRAM', 'QUEUED'],
      ['TIKTOK', 'QUEUED'],
    ]);
    const queued = t.queue.jobs.filter((j) => j.queue === 'publishing');
    expect(queued).toHaveLength(3);
    for (const q of queued) {
      expect(q.name).toBe('publishing.publish');
      expect(q.jobId).toMatch(/^publishing\.publish__[0-9a-f-]+__0$/);
      expect(Object.keys((q.payload as { data: object }).data).sort()).toEqual([
        'attempt',
        'publishJobId',
      ]);
      expect(JSON.stringify(q.payload)).not.toMatch(/mock-access|Cats purr/);
    }
    const ig = await t.prisma.publishJob.findFirstOrThrow({ where: { platform: 'INSTAGRAM' } });
    expect(ig.metadata).toMatchObject({ hashtags: ['cats', 'science'], privacy: null });

    // The same request again (double click, network retry): same jobs, nothing new queued.
    const again = (await post(`/videos/${v.id}/publish`, body).expect(202)).body as {
      jobs: Job[];
      replayed: boolean;
    };
    expect(again.replayed).toBe(true);
    expect(again.jobs.map((j) => j.id)).toEqual(res.jobs.map((j) => j.id));
    expect(t.queue.jobs.filter((j) => j.queue === 'publishing')).toHaveLength(3);
    // The same key with a different request is refused.
    expect(
      (
        await post(`/videos/${v.id}/publish`, {
          ...body,
          destinations: dests().slice(0, 1),
        }).expect(409)
      ).body.code,
    ).toBe('IDEMPOTENCY_KEY_REUSED');
    // A new request to an account that already has this revision is refused.
    expect(
      (
        await post(`/videos/${v.id}/publish`, {
          ...body,
          idempotencyKey: key(),
          destinations: dests().slice(0, 1),
        }).expect(409)
      ).body.code,
    ).toBe('ALREADY_PUBLISHED');
    // Two identical requests at the same moment still create one set of jobs.
    const k2 = key();
    await t.prisma.publishJob.updateMany({ data: { status: 'CANCELLED' } });
    const both = await Promise.all([
      post(`/videos/${v.id}/publish`, { ...body, idempotencyKey: k2 }),
      post(`/videos/${v.id}/publish`, { ...body, idempotencyKey: k2 }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([202, 202]);
    expect(await t.prisma.publishRequest.count({ where: { idempotencyKey: k2 } })).toBe(1);
    expect(await t.prisma.publishJob.count({ where: { status: 'QUEUED' } })).toBe(3);
  });

  it('sends the chosen format per destination, approved with the revision (Phase 22)', async () => {
    await allMedia();
    const v = (
      await post(`/script-versions/${versionId}/videos`, {
        extraOutputs: ['landscape-1080'],
      }).expect(202)
    ).body.video as { id: string; revision: number };
    const { checksum } = await finish(v.id);
    const body = new TextEncoder().encode(`mp4 16:9 ${v.id}`);
    const wide = createHash('sha256').update(body).digest('hex');
    const storageKey = `owners/${ownerId}/VIDEO/${v.id}-landscape.mp4`;
    t.storage.objects.set(storageKey, { body, contentType: 'video/mp4' });
    const out = await t.prisma.asset.create({
      data: {
        ownerId,
        kind: 'VIDEO',
        origin: 'GENERATED',
        status: 'READY',
        storageKey,
        mimeType: 'video/mp4',
        title: 'render 16:9',
        license: 'test',
        checksum: wide,
      },
    });
    await t.prisma.videoFormat.create({
      data: {
        ownerId,
        videoId: v.id,
        preset: 'landscape-1080',
        width: 1920,
        height: 1080,
        outputAssetId: out.id,
        checksum: wide,
        durationSec: 45,
        sizeBytes: body.byteLength,
        validation: { passed: true, checks: [] },
      },
    });
    await t.prisma.video.update({
      where: { id: v.id },
      data: { durationSec: 45, sizeBytes: 20_000_000 },
    });
    await approve(v.id, v.revision, checksum).expect(201);

    const send = (destinations: object[]) =>
      post(`/videos/${v.id}/publish`, {
        revision: v.revision,
        checksum,
        confirm: true,
        idempotencyKey: key(),
        destinations,
      });
    expect((await send([{ ...dests()[0]!, format: 'square-1080' }]).expect(409)).body.code).toBe(
      'FORMAT_NOT_FOUND',
    );
    const res = (
      await send([{ ...dests()[0]!, format: 'landscape-1080' }, dests()[2]!]).expect(202)
    ).body as { jobs: (Job & { format: string | null })[] };
    expect(res.jobs.map((j) => [j.platform, j.format])).toEqual([
      ['YOUTUBE', 'landscape-1080'],
      ['TIKTOK', null],
    ]);
    const rows = await t.prisma.publishJob.findMany({ where: { videoId: v.id } });
    const byPlatform = Object.fromEntries(rows.map((r) => [r.platform, r]));
    expect(byPlatform.YOUTUBE?.checksum).toBe(wide);
    expect(byPlatform.TIKTOK?.checksum).toBe(checksum);
    // The format is not stored as post metadata.
    expect(byPlatform.YOUTUBE?.metadata).not.toHaveProperty('format');
  });

  it('checks every destination against its platform and account (P12-BE-02)', async () => {
    const v = await approvedVideo();
    const limited = await account('tiktok', 'mock-limited-2');
    const res = await post(`/videos/${v.id}/publish`, {
      revision: v.revision,
      checksum: v.checksum,
      confirm: true,
      idempotencyKey: key(),
      destinations: [
        { socialAccountId: yt, title: '', privacy: 'friends' },
        {
          socialAccountId: ig,
          caption: 'x',
          privacy: 'public',
          thumbnailAssetId: crypto.randomUUID(),
        },
        { socialAccountId: tt, caption: 'x', privacy: 'PUBLIC' },
      ],
    }).expect(422);
    expect(res.body.code).toBe('METADATA_INVALID');
    const problems = res.body.details.problems as {
      platform: string;
      errors: { field: string }[];
    }[];
    expect(problems.map((p) => [p.platform, p.errors.map((e) => e.field).sort()])).toEqual([
      ['YOUTUBE', ['privacy', 'title']],
      ['INSTAGRAM', ['privacy', 'thumbnailAssetId']],
      ['TIKTOK', ['privacy']],
    ]);
    // An account missing a permission cannot be used.
    const r2 = await post(`/videos/${v.id}/publish`, {
      revision: v.revision,
      checksum: v.checksum,
      confirm: true,
      idempotencyKey: key(),
      destinations: [{ socialAccountId: limited, caption: 'x', privacy: 'SELF_ONLY' }],
    }).expect(422);
    expect(r2.body.details.problems[0].errors[0].message).toMatch(/permission/);
    // Too short for Instagram and TikTok.
    await t.prisma.video.update({ where: { id: v.id }, data: { durationSec: 2 } });
    const r3 = await post(`/videos/${v.id}/publish/preview`, {
      revision: v.revision,
      checksum: v.checksum,
      confirm: true,
      idempotencyKey: key(),
      destinations: dests(),
    }).expect(422);
    expect((r3.body.details.problems as { platform: string }[]).map((p) => p.platform)).toEqual([
      'INSTAGRAM',
      'TIKTOK',
    ]);
    // Duplicate accounts and unknown accounts.
    await post(`/videos/${v.id}/publish`, {
      revision: v.revision,
      checksum: v.checksum,
      confirm: true,
      idempotencyKey: key(),
      destinations: [dests()[0], dests()[0]],
    }).expect(400);
    expect(
      (
        await post(`/videos/${v.id}/publish`, {
          revision: v.revision,
          checksum: v.checksum,
          confirm: true,
          idempotencyKey: key(),
          destinations: [{ socialAccountId: crypto.randomUUID(), caption: 'x' }],
        }).expect(422)
      ).body.code,
    ).toBe('ACCOUNT_NOT_FOUND');
    expect(await t.prisma.publishJob.count()).toBe(0);
  });

  it("only publishes to the video's own project accounts", async () => {
    const v = await approvedVideo();
    const patch = (path: string, body: object) =>
      agent.patch(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
    const del = (path: string) => agent.delete(`/api/v1${path}`).set('x-csrf-token', csrf);
    const connectTo = async (project: string) => {
      const { authorizeUrl } = (
        await post(`/projects/${project}/social-accounts/youtube/connect`).expect(200)
      ).body as { authorizeUrl: string };
      const u = new URL(authorizeUrl);
      return u;
    };

    // A second project connects its own YouTube channel.
    const kids = (
      await post('/projects', { name: 'Kids Science', category: 'CHILDRENS_EDUCATION' }).expect(201)
    ).body.id as string;
    const u = await connectTo(kids);
    const kidsYt = (
      await post('/social-accounts/youtube/callback', {
        state: u.searchParams.get('state'),
        code: u.searchParams.get('code'),
      }).expect(201)
    ).body as { id: string; displayName: string; projectId: string; isDefault: boolean };
    expect(kidsYt.id).not.toBe(yt);
    expect(kidsYt).toMatchObject({
      displayName: 'Demo Channel kidsscience',
      projectId: kids,
      isDefault: true,
    });

    const own = (await get(`/projects/${projectId}/social-accounts`).expect(200)).body as {
      id: string;
      isDefault: boolean;
    }[];
    expect(own.map((a) => a.id).sort()).toEqual([yt, ig, tt].sort());
    expect(own.every((a) => a.isDefault)).toBe(true); // first of each platform in the project
    const kidsList = (await get(`/projects/${kids}/social-accounts`).expect(200)).body as {
      id: string;
    }[];
    expect(kidsList.map((a) => a.id)).toEqual([kidsYt.id]);
    const all = (await get('/social-accounts').expect(200)).body as {
      id: string;
      project: { id: string; name: string };
    }[];
    expect(all.find((a) => a.id === kidsYt.id)?.project).toMatchObject({
      id: kids,
      name: 'Kids Science',
    });

    // The cat video cannot go to the kids' channel.
    const publish = (socialAccountId: string) =>
      post(`/videos/${v.id}/publish/preview`, {
        revision: v.revision,
        checksum: v.checksum,
        confirm: true,
        idempotencyKey: key(),
        destinations: [{ socialAccountId, title: 'Cats', privacy: 'private' }],
      });
    const refused = await publish(kidsYt.id).expect(422);
    expect(refused.body.code).toBe('ACCOUNT_NOT_IN_PROJECT');
    expect(refused.body.message).toMatch(/connected to another project/);

    // Another project's account cannot be changed or disconnected through this project.
    await patch(`/projects/${projectId}/social-accounts/${kidsYt.id}`, { isDefault: false }).expect(
      404,
    );
    await del(`/projects/${projectId}/social-accounts/${kidsYt.id}`).expect(404);

    // Pre-selection is per project.
    const off = (
      await patch(`/projects/${projectId}/social-accounts/${yt}`, { isDefault: false }).expect(200)
    ).body as { isDefault: boolean };
    expect(off.isDefault).toBe(false);

    // Connecting the same channel again in the same project reconnects that connection.
    const again = await connectTo(projectId);
    const reconnected = (
      await post('/social-accounts/youtube/callback', {
        state: again.searchParams.get('state'),
        code: again.searchParams.get('code'),
      }).expect(201)
    ).body as { id: string; projectId: string; isDefault: boolean };
    expect(reconnected).toMatchObject({ id: yt, projectId, isDefault: false });
    await publish(yt).expect(200);

    // Disconnecting is refused while a post waits on the account.
    const when = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 16);
    const sched = (
      await post(`/videos/${v.id}/schedule`, {
        revision: v.revision,
        checksum: v.checksum,
        confirm: true,
        idempotencyKey: key(),
        destinations: [{ socialAccountId: yt, title: 'Cats', privacy: 'private' }],
        schedule: { localTime: when, timezone: 'UTC' },
      }).expect(202)
    ).body as { jobs: Job[] };
    const blocked = await del(`/projects/${projectId}/social-accounts/${yt}`).expect(409);
    expect(blocked.body.code).toBe('ACCOUNT_HAS_PENDING_POSTS');
    await post(`/publish-jobs/${sched.jobs[0]?.id ?? ''}/cancel`).expect(200);
    await del(`/projects/${projectId}/social-accounts/${yt}`).expect(204);
    await del(`/projects/${projectId}/social-accounts/${yt}`).expect(404);
    expect((await publish(yt).expect(422)).body.code).toBe('ACCOUNT_NOT_FOUND');
    // The kids' connection to the same channel is untouched.
    expect((await get(`/projects/${kids}/social-accounts`).expect(200)).body).toHaveLength(1);

    // Archived projects cannot connect or change accounts; unknown ids are 404.
    await t.prisma.project.update({ where: { id: kids }, data: { status: 'ARCHIVED' } });
    expect(
      (
        await patch(`/projects/${kids}/social-accounts/${kidsYt.id}`, { isDefault: true }).expect(
          409,
        )
      ).body.code,
    ).toBe('PROJECT_ARCHIVED');
    expect(
      (await post(`/projects/${kids}/social-accounts/youtube/connect`).expect(409)).body.code,
    ).toBe('PROJECT_ARCHIVED');
    await patch(`/projects/${projectId}/social-accounts/${crypto.randomUUID()}`, {
      isDefault: true,
    }).expect(404);
    await post(`/projects/${crypto.randomUUID()}/social-accounts/youtube/connect`).expect(404);
  });

  it('refuses an account when its project was archived during sign-in', async () => {
    const u = new URL(
      (await post(`/projects/${projectId}/social-accounts/tiktok/connect`).expect(200)).body
        .authorizeUrl as string,
    );
    await t.prisma.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });
    const res = await post('/social-accounts/tiktok/callback', {
      state: u.searchParams.get('state'),
      code: u.searchParams.get('code'),
    }).expect(409);
    expect(res.body.code).toBe('PROJECT_ARCHIVED');
  });

  it("keeps each owner's project accounts private", async () => {
    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    const as = (m: 'get' | 'patch' | 'delete' | 'post', path: string, body: object = {}) =>
      other.agent[m](`/api/v1${path}`).set('x-csrf-token', other.csrf).send(body);
    await as('get', `/projects/${projectId}/social-accounts`).expect(404);
    await as('patch', `/projects/${projectId}/social-accounts/${yt}`, { isDefault: true }).expect(
      404,
    );
    await as('delete', `/projects/${projectId}/social-accounts/${yt}`).expect(404);
    await as('delete', `/social-accounts/${yt}`).expect(404);
    // Nobody can connect an account into someone else's project.
    await as('post', `/projects/${projectId}/social-accounts/youtube/connect`).expect(404);
  });

  it('schedules in the user’s time zone, refuses impossible times, and cancels (P12-QA-04, P12-FE-03/04)', async () => {
    const v = await approvedVideo();
    const base = {
      revision: v.revision,
      checksum: v.checksum,
      confirm: true,
      destinations: dests().slice(0, 1),
    };
    const sched = async (localTime: string, timezone: string, status = 202) =>
      post(`/videos/${v.id}/schedule`, {
        ...base,
        idempotencyKey: key(),
        schedule: { localTime, timezone },
      }).expect(status);

    expect((await sched('2027-03-14T02:30', 'America/New_York', 422)).body.code).toBe(
      'SCHEDULE_TIME_NONEXISTENT',
    );
    expect((await sched('2020-01-01T09:00', 'Asia/Kathmandu', 422)).body.code).toBe(
      'SCHEDULE_TOO_SOON',
    );
    expect((await sched('2099-01-01T09:00', 'Asia/Kathmandu', 422)).body.code).toBe(
      'SCHEDULE_TOO_FAR',
    );
    await sched('2027-01-10T09:00', 'Mars/Olympus', 400);
    await sched('2027-02-30T09:00', 'UTC', 422);

    // A time 3 days ahead in Kathmandu (UTC+05:45).
    const when = new Date(Date.now() + 3 * 86_400_000);
    const local = new Date(when.getTime() + 345 * 60_000).toISOString().slice(0, 16);
    const res = (await sched(local, 'Asia/Kathmandu')).body as { jobs: Job[] };
    const job = res.jobs[0];
    expect(job?.status).toBe('SCHEDULED');
    // 09:00 local in Kathmandu is 03:15 UTC.
    expect(new Date(job?.scheduledAt ?? 0).getTime()).toBe(
      new Date(`${local}:00Z`).getTime() - 345 * 60_000,
    );
    expect(job?.scheduledLocal).toContain('(Asia/Kathmandu, UTC+05:45)');
    const q = t.queue.jobs.find((j) => j.queue === 'publishing');
    expect(q?.delayMs).toBeGreaterThan(3 * 86_400_000 - 120_000);
    expect(q?.delayMs).toBeLessThan(3 * 86_400_000 + 60_000);

    const cancelled = (await post(`/publish-jobs/${job?.id ?? ''}/cancel`).expect(200)).body as Job;
    expect(cancelled.status).toBe('CANCELLED');
    expect(t.queue.removed).toContain(`publishing.publish__${job?.id ?? ''}__0`);
    expect((await post(`/publish-jobs/${job?.id ?? ''}/cancel`).expect(409)).body.code).toBe(
      'NOT_CANCELLABLE',
    );

    // Rescheduling after a cancel is allowed; a new render then cancels it automatically.
    const again = (await sched(local, 'Asia/Kathmandu')).body as { jobs: Job[] };
    await render();
    const stale = await t.prisma.publishJob.findUniqueOrThrow({
      where: { id: again.jobs[0]?.id ?? '' },
    });
    expect(stale).toMatchObject({ status: 'CANCELLED', errorKind: 'APPROVAL_STALE' });
  });

  it('retries failed destinations independently and lists history per platform (P12-QA-03)', async () => {
    const v = await approvedVideo();
    const res = (
      await post(`/videos/${v.id}/publish`, {
        revision: v.revision,
        checksum: v.checksum,
        confirm: true,
        idempotencyKey: key(),
        destinations: dests(),
      }).expect(202)
    ).body as { jobs: Job[] };
    const [a, b, c] = res.jobs;
    // Partial success: YouTube published, Instagram failed, TikTok still processing.
    await t.prisma.publishJob.update({
      where: { id: a?.id },
      data: {
        status: 'PUBLISHED',
        remoteUrl: 'https://youtu.be/x',
        remotePostId: 'yt-post-1',
        publishedAt: new Date(),
      },
    });
    await t.prisma.publishJob.update({
      where: { id: b?.id },
      data: { status: 'FAILED', error: 'Instagram is down', errorKind: 'UNAVAILABLE', attempts: 3 },
    });
    await t.prisma.publishJob.update({
      where: { id: c?.id },
      data: { status: 'PROCESSING', remoteId: 'p1', attempts: 1 },
    });

    expect((await post(`/publish-jobs/${a?.id ?? ''}/retry`).expect(409)).body.code).toBe(
      'NOT_RETRYABLE',
    );
    expect((await post(`/publish-jobs/${c?.id ?? ''}/cancel`).expect(409)).body.code).toBe(
      'NOT_CANCELLABLE',
    );
    const retried = (await post(`/publish-jobs/${b?.id ?? ''}/retry`).expect(202)).body as Job & {
      logs: { event: string }[];
    };
    expect(retried.status).toBe('QUEUED');
    expect(retried.logs.map((l) => l.event)).toEqual(['queued', 'retry']);
    expect(t.queue.jobs.at(-1)?.jobId).toBe(`publishing.publish__${b?.id ?? ''}__4`);

    const list = (await get(`/publish-jobs?videoId=${v.id}`).expect(200)).body as {
      items: Job[];
      total: number;
    };
    expect(list.total).toBe(3);
    expect(Object.fromEntries(list.items.map((j) => [j.platform, j.status]))).toEqual({
      YOUTUBE: 'PUBLISHED',
      INSTAGRAM: 'QUEUED',
      TIKTOK: 'PROCESSING',
    });
    expect(
      (await get('/publish-jobs?platform=YOUTUBE&status=PUBLISHED').expect(200)).body.total,
    ).toBe(1);
    await get('/publish-jobs?status=DONE').expect(400);

    // Post-publish analytics: read back from the platform (stand-in counts in mock mode).
    expect((await get('/publish-jobs/stats').expect(200)).body).toMatchObject({
      published: 1,
      measured: 0,
      views: 0,
    });
    expect((await post('/publish-jobs/stats/refresh').expect(200)).body).toEqual({
      updated: 1,
      failed: 0,
    });
    const read = (await get(`/publish-jobs/${a?.id ?? ''}`).expect(200)).body as Job & {
      stats: { views: number; likes: number; comments: number; at: string } | null;
    };
    expect(read.stats?.views).toBeGreaterThan(0);
    expect(read.stats?.likes).toBeGreaterThanOrEqual(0);
    const sum = (await get('/publish-jobs/stats').expect(200)).body as { views: number };
    expect(sum.views).toBe(read.stats?.views);
    // Read again only when asked for one post; otherwise not within 15 minutes.
    expect((await post('/publish-jobs/stats/refresh').expect(200)).body.updated).toBe(0);
    expect(
      (await post(`/publish-jobs/${a?.id ?? ''}/stats/refresh`).expect(200)).body.updated,
    ).toBe(1);
    expect((await post(`/publish-jobs/${c?.id ?? ''}/stats/refresh`).expect(409)).body.code).toBe(
      'NOT_PUBLISHED',
    );

    // Calendar range: a post sits on the day it went out, else when it is due, else when made.
    await t.prisma.publishJob.update({
      where: { id: c?.id },
      data: { publishedAt: null, scheduledAt: new Date('2031-03-05T10:00:00Z') },
    });
    const range = (from: string, to: string) =>
      get(`/publish-jobs?videoId=${v.id}&from=${from}&to=${to}`);
    const march = (await range('2031-03-01T00:00:00Z', '2031-04-01T00:00:00Z').expect(200))
      .body as { items: Job[] };
    expect(march.items.map((j) => j.id)).toEqual([c?.id]);
    expect(
      (
        (await range('2031-04-01T00:00:00Z', '2031-05-01T00:00:00Z').expect(200)).body as {
          total: number;
        }
      ).total,
    ).toBe(0);
    await get('/publish-jobs?from=2031-03-01T00:00:00Z').expect(400);
    await range('2031-03-01T00:00:00Z', '2031-06-01T00:00:00Z').expect(400);

    // Retrying is refused once the approval is stale.
    await t.prisma.publishJob.update({ where: { id: b?.id }, data: { status: 'FAILED' } });
    await render();
    expect((await post(`/publish-jobs/${b?.id ?? ''}/retry`).expect(409)).body.code).toBe(
      'APPROVAL_STALE',
    );

    // Owner scoping.
    await createUser(t.prisma, 'other@example.com');
    const o = await loginAgent(t.app, 'other@example.com');
    await o.agent.get(`/api/v1/publish-jobs/${a?.id ?? ''}`).expect(404);
    await o.agent
      .post(`/api/v1/publish-jobs/${b?.id ?? ''}/retry`)
      .set('x-csrf-token', o.csrf)
      .expect(404);
    expect((await o.agent.get('/api/v1/publish-jobs').expect(200)).body.total).toBe(0);
    await o.agent
      .post(`/api/v1/videos/${v.id}/publish`)
      .set('x-csrf-token', o.csrf)
      .send({
        revision: v.revision,
        checksum: v.checksum,
        confirm: true,
        idempotencyKey: key(),
        destinations: [{ socialAccountId: yt, title: 't', privacy: 'public' }],
      })
      .expect(404);
  });

  it('cancels scheduled posts when the revision is rejected or re-rendered (AC-12.2)', async () => {
    const v = await approvedVideo();
    const later = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 16);
    const schedule = (dest: ReturnType<typeof dests>) =>
      post(`/videos/${v.id}/schedule`, {
        revision: v.revision,
        checksum: v.checksum,
        confirm: true,
        idempotencyKey: key(),
        destinations: dest,
        schedule: { localTime: later, timezone: 'UTC' },
      }).expect(202);
    const first = (await schedule(dests().slice(0, 1))).body as { jobs: Job[] };
    expect(first.jobs[0]?.status).toBe('SCHEDULED');
    expect((await publishability(v.id, v.revision)).publishable).toBe(true);

    await reject(v.id, v.revision, v.checksum, 'The intro is too long').expect(201);
    const cancelled = await t.prisma.publishJob.findUniqueOrThrow({
      where: { id: first.jobs[0]?.id ?? '' },
    });
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.errorKind).toBe('APPROVAL_STALE');
    expect(await itemStatus()).toBe('DRAFT');
    expect((await publishability(v.id, v.revision)).publishable).toBe(false);
    expect(t.queue.removed.length).toBeGreaterThan(0);

    // Approved again, scheduled again, then a new render withdraws it.
    await approve(v.id, v.revision, v.checksum).expect(201);
    const second = (await schedule(dests().slice(1, 2))).body as { jobs: Job[] };
    await render();
    const gone = await t.prisma.publishJob.findUniqueOrThrow({
      where: { id: second.jobs[0]?.id ?? '' },
    });
    expect(gone.status).toBe('CANCELLED');
    expect((await publishability(v.id, v.revision)).code).not.toBeNull();
  });

  it('suggests metadata from the script', async () => {
    const v = await approvedVideo();
    const d = (await get(`/videos/${v.id}/publish-defaults`).expect(200)).body;
    expect(d.title).toBeTruthy();
    expect(d.durationSec).toBe(45);
    expect(Array.isArray(d.hashtags)).toBe(true);
    expect(d.description).not.toMatch(/^0:00 /m);
  });

  it('adds chapters at the rendered times to a long video’s description', async () => {
    const v = await approvedVideo();
    await t.prisma.video.update({ where: { id: v.id }, data: { durationSec: sceneCount * 40 } });
    await t.prisma.videoScene.deleteMany({ where: { videoId: v.id } });
    const visual = await t.prisma.asset.findFirstOrThrow({ where: { ownerId } });
    await t.prisma.videoScene.createMany({
      data: Array.from({ length: sceneCount }, (_, index) => ({
        videoId: v.id,
        index,
        mode: 'TEMPLATE' as const,
        kind: 'POINT',
        transition: 'CUT',
        onScreenText: '',
        narration: 'x',
        motionPrompt: '',
        plannedSec: 5,
        startSec: index * 40,
        durationSec: 40,
        visualAssetId: visual.id,
      })),
    });
    const d = (await get(`/videos/${v.id}/publish-defaults`).expect(200)).body;
    const lines = (d.description as string).split('\n').filter((l) => /^\d+:\d\d /.test(l));
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines[0]).toMatch(/^0:00 \S/);
    expect(lines[1]).toMatch(/^0:40 \S/);
  });
});
