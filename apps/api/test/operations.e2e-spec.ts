import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Dashboard, notifications, usage and operations (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let otherId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);
  const del = (path: string) => agent.delete(`/api/v1${path}`).set('x-csrf-token', csrf);

  /** One project with an item, a script version, and a READY revision awaiting review. */
  async function world(owner: string, name = 'Cat Facts') {
    const project = await t.prisma.project.create({
      data: { ownerId: owner, name, category: 'ANIMALS_NATURE' },
    });
    const item = await t.prisma.contentItem.create({
      data: {
        ownerId: owner,
        projectId: project.id,
        title: `${name}: why cats purr`,
        category: 'ANIMALS_NATURE',
        contentType: 'FICTIONAL',
        status: 'IN_REVIEW',
      },
    });
    const script = await t.prisma.script.create({
      data: { ownerId: owner, contentItemId: item.id, language: 'en', latestVersion: 1 },
    });
    const version = await t.prisma.scriptVersion.create({
      data: {
        ownerId: owner,
        scriptId: script.id,
        version: 1,
        language: 'en',
        origin: 'GENERATED',
        content: {},
        contentHash: 'h',
        claimIds: [],
        durationSec: 30,
        notes: [],
      },
    });
    const video = await t.prisma.video.create({
      data: {
        ownerId: owner,
        contentItemId: item.id,
        scriptVersionId: version.id,
        revision: 1,
        language: 'en',
        mode: 'TEMPLATE',
        status: 'READY',
        settings: {},
        checksum: 'a'.repeat(64),
        durationSec: 30,
        sizeBytes: 1000,
        completedAt: new Date(),
      },
    });
    return { project, item, version, video };
  }

  async function genJob(
    owner: string,
    o: { type: string; entityType: string; entityId: string; status: 'FAILED' | 'SUCCEEDED' },
    secs = 10,
  ) {
    const started = new Date(Date.now() - secs * 1000 - 5000);
    return t.prisma.generationJob.create({
      data: {
        ownerId: owner,
        ...o,
        correlationId: crypto.randomUUID(),
        error: o.status === 'FAILED' ? 'The voice provider is unavailable' : null,
        provider: 'elevenlabs',
        startedAt: started,
        finishedAt: new Date(started.getTime() + secs * 1000),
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
    t.queue.letters = [];
    t.queue.failing = false;
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
    otherId = (await createUser(t.prisma, 'other@example.com')).id;
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
  });

  it('shows the real state on the dashboard, scoped to the owner (P13-FE-01, AC-13.1)', async () => {
    const w = await world(ownerId);
    await world(otherId, 'Not mine');
    await genJob(ownerId, {
      type: 'video.media',
      entityType: 'script_version_media',
      entityId: w.version.id,
      status: 'FAILED',
    });
    await t.prisma.generationJob.create({
      data: {
        ownerId,
        type: 'video.render',
        entityType: 'video',
        entityId: w.video.id,
        status: 'RUNNING',
        progress: 40,
        correlationId: 'c',
      },
    });

    const d = (await get('/dashboard').expect(200)).body as {
      counts: Record<string, number>;
      recentItems: { title: string }[];
      awaitingApproval: { videoId: string; revision: number }[];
      runningJobs: { label: string; link: string; progress: number }[];
    };
    expect(d.counts).toMatchObject({
      projects: 1,
      contentItems: 1,
      awaitingApproval: 1,
      failed7d: 1,
      scheduledPosts: 0,
    });
    expect(d.recentItems.map((i) => i.title)).toEqual(['Cat Facts: why cats purr']);
    expect(d.awaitingApproval[0]).toMatchObject({ videoId: w.video.id, revision: 1 });
    expect(d.runningJobs[0]).toMatchObject({
      label: 'Video render',
      progress: 40,
      link: `/content/${w.item.id}/video`,
    });

    // Approving the revision takes it off the list.
    await t.prisma.approval.create({
      data: {
        ownerId,
        contentItemId: w.item.id,
        videoId: w.video.id,
        revision: 1,
        checksum: 'a'.repeat(64),
        decision: 'APPROVED',
        comment: '',
        reviewerId: ownerId,
      },
    });
    expect(((await get('/dashboard').expect(200)).body as typeof d).counts.awaitingApproval).toBe(
      0,
    );
  });

  it('derives notifications with links and tracks what was read (P13-FE-02, AC-13.2)', async () => {
    const w = await world(ownerId);
    await world(otherId, 'Not mine');
    await genJob(ownerId, {
      type: 'content.script',
      entityType: 'content_item_script',
      entityId: w.item.id,
      status: 'FAILED',
    });
    await t.prisma.socialAccount.create({
      data: {
        ownerId,
        projectId: w.project.id,
        platform: 'TIKTOK',
        remoteId: 'r',
        displayName: 'demostudio',
        scopes: [],
        status: 'EXPIRED',
        lastError: 'TikTok access expired; reconnect',
      },
    });
    type N = {
      items: { kind: string; title: string; body: string | null; link: string; unread: boolean }[];
      unread: number;
    };
    const n = (await get('/notifications').expect(200)).body as N;
    expect(n.items.map((i) => i.kind).sort()).toEqual([
      'ACCOUNT_ATTENTION',
      'JOB_FAILED',
      'REVIEW_READY',
    ]);
    expect(n.unread).toBe(3);
    const failed = n.items.find((i) => i.kind === 'JOB_FAILED');
    // Actionable: says what failed, why, and where to go.
    expect(failed).toMatchObject({
      title: 'Script writing failed · Cat Facts: why cats purr',
      body: 'The voice provider is unavailable',
      link: `/content/${w.item.id}/script`,
    });
    expect(n.items.find((i) => i.kind === 'ACCOUNT_ATTENTION')?.link).toBe('/integrations');
    expect(n.items.some((i) => i.title.includes('Not mine'))).toBe(false);

    expect((await post('/notifications/read').expect(200)).body).toEqual({ unread: 0 });
    expect(((await get('/notifications').expect(200)).body as N).unread).toBe(0);
    // Something new after reading is unread again.
    await new Promise((r) => setTimeout(r, 10));
    await genJob(
      ownerId,
      { type: 'video.render', entityType: 'video', entityId: w.video.id, status: 'FAILED' },
      0,
    );
    await t.prisma.generationJob.updateMany({
      where: { type: 'video.render' },
      data: { finishedAt: new Date(Date.now() + 1000) },
    });
    expect(((await get('/notifications').expect(200)).body as N).unread).toBe(1);
  });

  it('aggregates usage and estimated cost by kind, provider, project and day (P13-BE-03, AC-13.3)', async () => {
    const a = await world(ownerId, 'Cat Facts');
    const b = await world(ownerId, 'Science');
    const o = await world(otherId, 'Not mine');
    const ev = (owner: string, projectId: string, kind: string, extra: object) =>
      t.prisma.usageEvent.create({
        data: { ownerId: owner, projectId, kind: kind as 'LLM', unit: 'tokens', ...extra } as never,
      });
    await ev(ownerId, a.project.id, 'LLM', {
      provider: 'openai',
      model: 'gpt-4o',
      quantity: 1000,
      costUsd: 0.0025,
    });
    await ev(ownerId, b.project.id, 'VOICE', {
      provider: 'elevenlabs',
      model: 'v2',
      quantity: 500,
      unit: 'characters',
      costUsd: 0.09,
    });
    await ev(ownerId, b.project.id, 'RENDER', {
      provider: 'ffmpeg',
      quantity: 12.5,
      unit: 'seconds',
      costUsd: 0,
    });
    await ev(otherId, o.project.id, 'LLM', { provider: 'openai', quantity: 9, costUsd: 99 });

    const u = (await get('/usage?days=7').expect(200)).body as {
      totalCostUsd: number;
      estimated: boolean;
      byKind: { kind: string; quantity: number }[];
      byProject: { name: string; costUsd: number; events: number }[];
      byProvider: { provider: string }[];
      byDay: { date: string; events: number }[];
      recent: unknown[];
    };
    expect(u.estimated).toBe(true);
    expect(u.totalCostUsd).toBeCloseTo(0.0925, 4);
    expect(u.byProject).toEqual([
      expect.objectContaining({ name: 'Science', events: 2, costUsd: 0.09 }),
      expect.objectContaining({ name: 'Cat Facts', events: 1, costUsd: 0.0025 }),
    ]);
    expect(u.byKind.find((k) => k.kind === 'RENDER')?.quantity).toBe(12.5);
    expect(u.byDay).toHaveLength(7);
    expect(u.byDay.at(-1)?.events).toBe(3);
    expect(u.recent).toHaveLength(3);
    await get('/usage?days=0').expect(400);
    await get('/usage?days=91').expect(400);
  });

  it('reports queue depth, job durations, failures and renders (P13-BE-02)', async () => {
    const w = await world(ownerId);
    await genJob(
      ownerId,
      { type: 'video.render', entityType: 'video', entityId: w.video.id, status: 'SUCCEEDED' },
      10,
    );
    await genJob(
      ownerId,
      { type: 'video.render', entityType: 'video', entityId: w.video.id, status: 'SUCCEEDED' },
      30,
    );
    await genJob(
      ownerId,
      { type: 'video.render', entityType: 'video', entityId: w.video.id, status: 'FAILED' },
      1,
    );
    type M = {
      queues: { queue: string; counts: { waiting: number } | null }[];
      jobs: { type: string; total: number; failed: number; avgSec: number; p95Sec: number }[];
      providerFailures: { provider: string; failed: number }[];
      renders: { total: number; ready: number };
    };
    const m = (await get('/ops/metrics?days=7').expect(200)).body as M;
    expect(m.queues.map((q) => q.queue)).toEqual([
      'content',
      'verification',
      'video',
      'render',
      'publishing',
    ]);
    expect(m.jobs).toEqual([
      expect.objectContaining({
        type: 'video.render',
        total: 3,
        failed: 1,
        avgSec: 20,
        p95Sec: 30,
      }),
    ]);
    expect(m.providerFailures).toEqual([{ provider: 'elevenlabs', failed: 1 }]);
    expect(m.renders).toMatchObject({ total: 1, ready: 1 });
    // Redis down: counts are unknown, the rest still works.
    t.queue.failing = true;
    const down = (await get('/ops/metrics').expect(200)).body as M;
    expect(down.queues.every((q) => q.counts === null)).toBe(true);
    expect((await get('/ops/dead-letters').expect(200)).body).toEqual([]);
  });

  it('lists only the owner’s dead letters and retries them in a controlled way (P13-BE-04)', async () => {
    const w = await world(ownerId);
    const failed = await genJob(ownerId, {
      type: 'video.render',
      entityType: 'video',
      entityId: w.video.id,
      status: 'FAILED',
    });
    const env = (owner: string, generationJobId?: string) => ({
      schemaVersion: 1,
      correlationId: crypto.randomUUID(),
      ownerId: owner,
      entityId: w.video.id,
      ...(generationJobId ? { generationJobId } : {}),
      data: { videoId: w.video.id },
    });
    const letter = (queue: string, id: string, original: unknown) => ({
      queue,
      id,
      name: queue === 'publishing' ? 'publishing.publish' : 'video.render',
      original,
      failedReason: 'ffmpeg crashed',
      originalJobId: `video.render__${failed.id}`,
      // Newest first: letter 1 failed most recently. Fixed times keep the order stable.
      at: new Date(Date.UTC(2026, 0, 1, 12, 0, 10 - Number(id))),
    });
    t.queue.letters = [
      letter('video', '1', env(ownerId, failed.id)),
      letter('video', '2', env(otherId, crypto.randomUUID())),
      letter('publishing', '3', env(ownerId)),
    ];
    const list = (await get('/ops/dead-letters').expect(200)).body as {
      id: string;
      queue: string;
      label: string;
    }[];
    expect(list.map((l) => [l.queue, l.id])).toEqual([
      ['video', '1'],
      ['publishing', '3'],
    ]);
    expect(list[0]?.label).toBe('Video render');

    await post('/ops/dead-letters/video/2/retry').expect(404); // someone else's
    await post('/ops/dead-letters/video/abc/retry').expect(400);
    await post('/ops/dead-letters/nope/1/retry').expect(400);
    expect(
      ((await post('/ops/dead-letters/publishing/3/retry').expect(409)).body as { code: string })
        .code,
    ).toBe('USE_PUBLISH_RETRY');

    const r = (await post('/ops/dead-letters/video/1/retry').expect(202)).body as {
      jobId: string;
    };
    expect(r.jobId).toMatch(/^video\.render__.+__retry\d+$/);
    expect(t.queue.jobs).toEqual([
      expect.objectContaining({ queue: 'video', name: 'video.render', jobId: r.jobId }),
    ]);
    const job = await t.prisma.generationJob.findUniqueOrThrow({ where: { id: failed.id } });
    expect([job.status, job.error]).toEqual(['QUEUED', null]);
    expect(t.queue.letters.map((l) => l.id)).toEqual(['2', '3']);

    // A job that is no longer failed is not retried twice.
    t.queue.letters.push(letter('video', '4', env(ownerId, failed.id)));
    expect(
      ((await post('/ops/dead-letters/video/4/retry').expect(409)).body as { code: string }).code,
    ).toBe('NOT_RETRYABLE');
    await del('/ops/dead-letters/video/4').expect(204);
    await del('/ops/dead-letters/video/2').expect(404);
    expect(t.queue.letters.map((l) => l.id)).toEqual(['2', '3']);
  });
});
