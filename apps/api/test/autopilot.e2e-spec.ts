import { EMPTY_SCRIPT_BRIEF, heuristicScript } from '@uvs/ai-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

  it('waits at the verification gate for factual items and at a failed step', async () => {
    const id = await item('How tides work', 'FACTUAL');
    const s = await advance(id);
    expect(s.stage).toBe('WAITING');
    expect(s.message).toMatch(/verify the factual claims/);
    expect(t.queue.jobs).toHaveLength(0);
    expect(await t.prisma.generationJob.count()).toBe(0);

    // A fictional item whose script job failed is not retried on its own.
    const story = await item('A story', 'FICTIONAL');
    await advance(story);
    await t.prisma.generationJob.updateMany({ data: { status: 'FAILED', error: 'model down' } });
    expect(await status(story)).toMatchObject({ stage: 'FAILED' });
    expect((await status(story)).message).toContain('model down');
    await advance(story);
    expect(t.queue.jobs).toHaveLength(1);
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
});
