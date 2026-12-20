import { EMPTY_SCRIPT_BRIEF, heuristicScript } from '@uvs/ai-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOST_STEP_MESSAGE } from '@uvs/database';
import { AutopilotService } from '../src/autopilot/autopilot.service.js';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

/**
 * Phase 15: autopilot takes the one-click steps (script → media → render) through the same
 * services and gates as a person, and stops at review.
 */
describe('Autopilot (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let projectId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);
  const status = async (id: string) =>
    (await get(`/content-items/${id}/autopilot`).expect(200)).body;
  const advance = async (id: string) =>
    (await post(`/content-items/${id}/autopilot/advance`).expect(200)).body;
  const finishJobs = () =>
    t.prisma.generationJob.updateMany({
      where: { status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'SUCCEEDED', finishedAt: new Date() },
    });

  async function item(title: string, contentType: 'FICTIONAL' | 'FACTUAL', autopilot = true) {
    const id = (
      await post(`/projects/${projectId}/content-items`, {
        title,
        mode: 'IDEA',
        brief: { autopilot },
        factCheck: true,
      }).expect(201)
    ).body.id as string;
    await t.prisma.contentItem.update({ where: { id }, data: { contentType } });
    return id;
  }

  /** What the script worker would store. */
  async function writeScript(itemId: string) {
    const content = heuristicScript({
      language: 'en',
      mode: 'IDEA',
      brief: EMPTY_SCRIPT_BRIEF,
      assets: [],
      item: {
        title: 'The lost kite',
        topic: 'a kite',
        prompt: '',
        contentType: 'FICTIONAL',
        category: 'OTHER',
        riskLevel: 'LOW',
      },
      rules: {
        safety: {},
        style: { tone: '', readingLevel: '', callToAction: '' },
        disclosure: { aiGeneratedLabel: true },
      },
      defaults: { channelName: 'C', durationSec: 30, visualStyle: 'watercolor', tone: '' },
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
    const script = await t.prisma.script.create({
      data: { ownerId, contentItemId: itemId, language: 'en', latestVersion: 1 },
    });
    const v = await t.prisma.scriptVersion.create({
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
    });
    return { versionId: v.id, scenes: content.scenes.length };
  }

  /** What the media worker would select for every scene. */
  async function makeMedia(versionId: string, scenes: number) {
    for (let i = 0; i < scenes; i++)
      for (const [role, kind] of [
        ['VISUAL', 'IMAGE'],
        ['VOICE', 'AUDIO'],
      ] as const) {
        const a = await t.prisma.asset.create({
          data: {
            ownerId,
            kind,
            origin: 'GENERATED',
            status: 'READY',
            storageKey: `k/${String(Math.random())}`,
            mimeType: kind === 'IMAGE' ? 'image/png' : 'audio/wav',
            title: kind,
            license: 'test',
            durationSec: kind === 'AUDIO' ? 2 : null,
          },
        });
        await t.prisma.mediaSelection.create({
          data: { ownerId, scriptVersionId: versionId, sceneIndex: i, role, assetId: a.id },
        });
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
    t.queue.lost.clear();
    t.queue.failing = false;
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
    projectId = (await post('/projects', { name: 'Stories', category: 'OTHER' }).expect(201)).body
      .id;
  });

  it('runs script → media → render and stops at review, never approving', async () => {
    const id = await item('The lost kite', 'FICTIONAL');
    expect(await status(id)).toMatchObject({ enabled: true, stage: 'SCRIPT' });

    expect(await advance(id)).toMatchObject({ stage: 'WORKING' });
    expect(t.queue.jobs.map((j) => j.name)).toEqual(['content.script']);
    // While a step runs, nothing more is queued.
    await advance(id);
    expect(t.queue.jobs).toHaveLength(1);

    await finishJobs();
    const { versionId, scenes } = await writeScript(id);
    expect(await status(id)).toMatchObject({ stage: 'MEDIA' });
    expect(await advance(id)).toMatchObject({ stage: 'WORKING' });
    expect(t.queue.jobs.map((j) => j.name)).toEqual(['content.script', 'video.media']);

    await finishJobs();
    await makeMedia(versionId, scenes);
    expect(await status(id)).toMatchObject({ stage: 'RENDER' });
    // The background sweep takes the same step.
    expect(await t.app.get(AutopilotService).run()).toBe(1);
    expect(t.queue.jobs.map((j) => j.name)).toEqual([
      'content.script',
      'video.media',
      'video.render',
    ]);
    const video = await t.prisma.video.findFirstOrThrow({ where: { scriptVersionId: versionId } });
    expect(await status(id)).toMatchObject({ stage: 'WORKING' });

    await t.prisma.video.update({ where: { id: video.id }, data: { status: 'READY' } });
    expect(await status(id)).toMatchObject({ stage: 'REVIEW' });
    expect(await t.app.get(AutopilotService).run()).toBe(0);
    expect(await t.prisma.approval.count()).toBe(0);
    expect(await t.prisma.publishJob.count()).toBe(0);

    // The person edits the script: no new render on its own, only when they continue.
    const v1 = await t.prisma.scriptVersion.findUniqueOrThrow({ where: { id: versionId } });
    const v2 = await t.prisma.scriptVersion.create({
      data: {
        ownerId,
        scriptId: v1.scriptId,
        version: 2,
        language: 'en',
        origin: 'EDITED',
        content: v1.content as object,
        contentHash: 'h2',
        claimIds: [],
        durationSec: 30,
        notes: [],
      },
    });
    const waiting = await status(id);
    expect(waiting).toMatchObject({ stage: 'MEDIA' });
    expect(waiting.message).toMatch(/script changed/);
    expect(await t.app.get(AutopilotService).run()).toBe(0);
    expect(t.queue.jobs).toHaveLength(3);
    await advance(id);
    expect(t.queue.jobs.at(-1)?.name).toBe('video.media');
    expect(await t.prisma.generationJob.count({ where: { entityId: v2.id } })).toBe(1);
  });

  it("renders in a reference video's frame (P24-03)", async () => {
    const ref = await t.prisma.asset.create({
      data: {
        ownerId,
        kind: 'VIDEO',
        origin: 'UPLOADED',
        status: 'READY',
        storageKey: 'k/ref',
        mimeType: 'video/mp4',
        title: 'Reference',
        license: 'own',
        metadata: {
          rhythmStatus: 'READY',
          rhythm: {
            durationSec: 4,
            width: 1080,
            height: 1080,
            fps: 30,
            aspect: '1:1',
            cuts: [2],
            shotLengths: [2, 2],
            avgShotSec: 2,
            medianShotSec: 2,
            pace: 'FAST',
            analysedSec: 4,
          },
        },
      },
    });
    const id = await item('The lost kite', 'FICTIONAL');
    await t.prisma.contentItem.update({
      where: { id },
      data: { brief: { autopilot: true, reference: { url: null, notes: '', assetId: ref.id } } },
    });
    await advance(id);
    await finishJobs();
    const { versionId, scenes } = await writeScript(id);
    await advance(id);
    await finishJobs();
    await makeMedia(versionId, scenes);
    expect(await status(id)).toMatchObject({ stage: 'RENDER' });
    await advance(id);
    const video = await t.prisma.video.findFirstOrThrow({ where: { scriptVersionId: versionId } });
    expect(video.settings).toMatchObject({ preset: 'square-1080', width: 1080, height: 1080 });
  });

  it('waits at the verification gate for factual items and at a failed step', async () => {
    // A factual item: autopilot starts the research and the automatic claim checks itself...
    const id = await item('How tides work', 'FACTUAL');
    await advance(id);
    expect(t.queue.jobs.map((j) => j.name)).toEqual(['content.research']);
    expect(await status(id)).toMatchObject({ stage: 'WORKING' });
    const report = await t.prisma.researchReport.findFirstOrThrow({ where: { contentItemId: id } });
    await t.prisma.researchReport.update({
      where: { id: report.id },
      data: { status: 'COMPLETED' },
    });
    await t.prisma.researchSnapshot.create({
      data: {
        ownerId: report.ownerId,
        reportId: report.id,
        version: 1,
        sources: [],
        summary: {},
        hash: 'h',
      },
    });
    expect((await status(id)).message).toMatch(/check the claims/);
    await advance(id);
    expect(t.queue.jobs.map((j) => j.name)).toEqual(['content.research', 'verification.run']);
    await t.prisma.generationJob.updateMany({
      where: { entityId: report.id },
      data: { status: 'SUCCEEDED' },
    });
    // ...but approving claims is the person's: it waits there, and writes no script.
    const s = await status(id);
    expect(s.stage).toBe('WAITING');
    expect(s.message).toMatch(/approve or remove the claims/);
    await advance(id);
    expect(t.queue.jobs).toHaveLength(2);

    // A fictional item whose script job failed is not retried on its own.
    const story = await item('A story', 'FICTIONAL');
    await advance(story);
    await t.prisma.generationJob.updateMany({
      where: { entityId: story },
      data: { status: 'FAILED', error: 'model down' },
    });
    expect(await status(story)).toMatchObject({ stage: 'FAILED' });
    expect((await status(story)).message).toContain('model down');
    await advance(story);
    expect(t.queue.jobs).toHaveLength(3);
  });

  it('releases a step whose worker died, tries it once more, then waits for the person', async () => {
    const svc = t.app.get(AutopilotService);
    const later = (min: number) => new Date(Date.now() + min * 60_000);
    const id = await item('The lost kite', 'FICTIONAL');
    await advance(id);
    const first = await t.prisma.generationJob.findFirstOrThrow();

    // Still in the queue, or quiet for less than 10 minutes: never released.
    expect(await svc.releaseLost(later(30))).toBe(0);
    t.queue.lost.add(first.id);
    expect(await svc.releaseLost(later(5))).toBe(0);
    // Redis cannot be read: nothing counts as lost.
    t.queue.failing = true;
    expect(await svc.releaseLost(later(30))).toBe(0);
    t.queue.failing = false;

    expect(await svc.releaseLost(later(11))).toBe(1);
    const failed = await t.prisma.generationJob.findUniqueOrThrow({ where: { id: first.id } });
    expect(failed).toMatchObject({ status: 'FAILED', error: LOST_STEP_MESSAGE });
    expect(await status(id)).toMatchObject({ stage: 'SCRIPT' });
    expect((await status(id)).message).toMatch(/tries once more/);
    // The background sweep retries it by itself.
    expect(await svc.run()).toBe(1);
    expect(t.queue.jobs.map((j) => j.name)).toEqual(['content.script', 'content.script']);

    // Lost a second time: autopilot stops and says why.
    const second = await t.prisma.generationJob.findFirstOrThrow({ where: { status: 'QUEUED' } });
    t.queue.lost.add(second.id);
    expect(await svc.releaseLost(later(11))).toBe(1);
    const s = await status(id);
    expect(s.stage).toBe('FAILED');
    expect(s.message).toContain('stopped without finishing');
    expect(await svc.run()).toBe(0);
  });

  it('a lost render fails its video, so it never shows rendering forever', async () => {
    const id = await item('The lost kite', 'FICTIONAL');
    const { versionId, scenes } = await writeScript(id);
    await makeMedia(versionId, scenes);
    await t.prisma.generationJob.create({
      data: {
        ownerId,
        type: 'video.media',
        entityType: 'script_version_media',
        entityId: versionId,
        status: 'SUCCEEDED',
        correlationId: 'c',
      },
    });
    await advance(id);
    const render = await t.prisma.generationJob.findFirstOrThrow({
      where: { type: 'video.render' },
    });
    t.queue.lost.add(render.id);
    expect(await t.app.get(AutopilotService).releaseLost(new Date(Date.now() + 11 * 60_000))).toBe(
      1,
    );
    const video = await t.prisma.video.findFirstOrThrow({ where: { scriptVersionId: versionId } });
    expect(video).toMatchObject({ status: 'FAILED', error: LOST_STEP_MESSAGE });
    expect(await status(id)).toMatchObject({ stage: 'RENDER' });
  });

  it('tries a temporary failure again by itself after a wait, a few times, then asks the person', async () => {
    const story = await item('A story', 'FICTIONAL');
    await advance(story);
    const ago = (min: number) => new Date(Date.now() - min * 60_000);
    const busy = 'The AI service is busy (temporary)';
    await t.prisma.generationJob.updateMany({
      data: { status: 'FAILED', error: busy, finishedAt: ago(1) },
    });
    // Too soon: it says when it will try, and the sweep leaves it.
    const waiting = await status(story);
    expect(waiting).toMatchObject({ stage: 'WAITING' });
    expect(waiting.message).toMatch(/The AI service is busy\. This usually passes/);
    expect(waiting.message).not.toContain('(temporary)');
    expect(await t.app.get(AutopilotService).run()).toBe(0);
    expect(t.queue.jobs).toHaveLength(1);

    // After the wait, the sweep tries again.
    await t.prisma.generationJob.updateMany({ data: { finishedAt: ago(3) } });
    expect(await t.app.get(AutopilotService).run()).toBe(1);
    expect(t.queue.jobs).toHaveLength(2);

    // Each further try waits longer (10, then 30 minutes); after three, the person decides.
    await t.prisma.generationJob.updateMany({
      data: { status: 'FAILED', error: busy, finishedAt: ago(5) },
    });
    expect((await status(story)).stage).toBe('WAITING');
    await t.prisma.generationJob.updateMany({ data: { finishedAt: ago(11) } });
    expect(await t.app.get(AutopilotService).run()).toBe(1);
    await t.prisma.generationJob.updateMany({
      data: { status: 'FAILED', error: busy, finishedAt: ago(31) },
    });
    expect(await t.app.get(AutopilotService).run()).toBe(1);
    await t.prisma.generationJob.updateMany({
      data: { status: 'FAILED', error: busy, finishedAt: ago(120) },
    });
    const stopped = await status(story);
    expect(stopped.stage).toBe('FAILED');
    expect(stopped.message).toMatch(/already tried again/);
    expect(await t.app.get(AutopilotService).run()).toBe(0);
    expect(t.queue.jobs).toHaveLength(4);
  });

  it('reaches new items however many others are waiting', async () => {
    // Items waiting for a person never change; the sweep must still get past them.
    // Factual items whose research is already running.
    for (const n of [1, 2, 3, 4, 5]) {
      const f = await item(`Fact ${n}`, 'FACTUAL');
      await advance(f);
    }
    t.queue.jobs.length = 0;
    await item('A new story', 'FICTIONAL');
    expect(await t.app.get(AutopilotService).run(2)).toBe(1);
    expect(t.queue.jobs.map((j) => j.name)).toEqual(['content.script']);
  });

  it('does nothing when off, and is owner-scoped', async () => {
    const id = await item('Manual', 'FICTIONAL', false);
    expect(await advance(id)).toMatchObject({ enabled: false, stage: 'OFF' });
    expect(await t.app.get(AutopilotService).run()).toBe(0);
    expect(t.queue.jobs).toHaveLength(0);

    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    await other.agent.get(`/api/v1/content-items/${id}/autopilot`).expect(404);
    await other.agent
      .post(`/api/v1/content-items/${id}/autopilot/advance`)
      .set('x-csrf-token', other.csrf)
      .expect(404);
  });
  it('reports each step from research to publishing for the item page (progress)', async () => {
    type P = { current: string | null; steps: { key: string; state: string; detail: string }[] };
    const progress = async (id: string) =>
      (await get(`/content-items/${id}/progress`).expect(200)).body as P;
    const states = (p: P) => Object.fromEntries(p.steps.map((s) => [s.key, s.state]));

    const fact = await progress(await item('How tides work', 'FACTUAL', false));
    expect(states(fact)).toMatchObject({ research: 'todo', verify: 'todo', script: 'todo' });
    expect(fact.current).toBe('research');

    const id = await item('The lost kite', 'FICTIONAL', false);
    let p = await progress(id);
    expect(p.steps.map((s) => s.key)).toEqual([
      'research',
      'verify',
      'script',
      'media',
      'video',
      'review',
      'publish',
    ]);
    expect(states(p)).toMatchObject({ research: 'skipped', verify: 'skipped', script: 'todo' });
    expect(p.current).toBe('script');

    const { versionId, scenes } = await writeScript(id);
    await makeMedia(versionId, scenes);
    await t.prisma.generationJob.create({
      data: {
        ownerId,
        type: 'video.media',
        entityType: 'script_version_media',
        entityId: versionId,
        status: 'SUCCEEDED',
        correlationId: crypto.randomUUID(),
      },
    });
    p = await progress(id);
    expect(states(p)).toMatchObject({ script: 'done', media: 'done', video: 'todo' });
    expect(p.current).toBe('video');

    const video = await t.prisma.video.create({
      data: {
        ownerId,
        contentItemId: id,
        scriptVersionId: versionId,
        revision: 1,
        status: 'RENDERING',
        language: 'en',
        mode: 'TEMPLATE',
        settings: {},
      },
    });
    expect(states(await progress(id)).video).toBe('working');
    await t.prisma.video.update({
      where: { id: video.id },
      data: { status: 'READY', checksum: 'c' },
    });
    p = await progress(id);
    expect(states(p)).toMatchObject({ video: 'done', review: 'todo', publish: 'todo' });
    expect(p.current).toBe('review');

    await t.prisma.approval.create({
      data: {
        ownerId,
        contentItemId: id,
        videoId: video.id,
        revision: 1,
        checksum: 'c',
        decision: 'APPROVED',
        comment: '',
        reviewerId: ownerId,
      },
    });
    p = await progress(id);
    expect(states(p).review).toBe('done');
    expect(p.steps.find((s) => s.key === 'publish')?.detail).toBe('Choose where to post');
    expect(p.current).toBe('publish');

    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    await other.agent.get(`/api/v1/content-items/${id}/progress`).expect(404);
  });

  it('holds a planned item until its start time, unless the person starts it', async () => {
    const id = await item('Planned for later', 'FICTIONAL');
    const brief = (startAt: string) =>
      agent
        .patch(`/api/v1/content-items/${id}`)
        .set('x-csrf-token', csrf)
        .send({ brief: { autopilot: true, startAt } })
        .expect(200);
    const sweep = () => t.app.get(AutopilotService).run();

    await brief(new Date(Date.now() + 86_400_000).toISOString());
    expect((await status(id)).stage).toBe('SCHEDULED');
    expect(await sweep()).toBe(0);

    await brief(new Date(Date.now() - 1000).toISOString());
    expect((await status(id)).stage).toBe('SCRIPT');
    expect(await sweep()).toBe(1);
    expect((await status(id)).stage).toBe('WORKING');

    const early = await item('Started by hand', 'FICTIONAL');
    await agent
      .patch(`/api/v1/content-items/${early}`)
      .set('x-csrf-token', csrf)
      .send({
        brief: { autopilot: true, startAt: new Date(Date.now() + 86_400_000).toISOString() },
      })
      .expect(200);
    expect((await advance(early)).stage).toBe('WORKING');
  });
});
