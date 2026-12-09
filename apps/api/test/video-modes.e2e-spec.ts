import type { Prisma } from '@uvs/database';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

/** Phase 15: video mode and brief on content items. */
describe('Video modes and briefs (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let projectId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const patch = (path: string, body: object) =>
    agent.patch(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);

  let n = 0;
  async function asset(
    owner: string,
    over: Partial<Prisma.AssetUncheckedCreateInput> = {},
  ): Promise<string> {
    const a = await t.prisma.asset.create({
      data: {
        ownerId: owner,
        kind: 'IMAGE',
        origin: 'UPLOADED',
        status: 'READY',
        storageKey: `k/${String(++n)}.png`,
        mimeType: 'image/png',
        title: 'Photo',
        license: 'owner',
        ...over,
      },
    });
    return a.id;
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
    projectId = (await post('/projects', { name: 'Videos', category: 'OTHER' }).expect(201)).body
      .id;
  });

  it('defaults to IDEA with an empty brief, and old rows read with defaults', async () => {
    const item = await post(`/projects/${projectId}/content-items`, { title: 'Cats' }).expect(201);
    expect(item.body.mode).toBe('IDEA');
    expect(item.body.brief).toMatchObject({
      durationSec: null,
      script: '',
      assetIds: [],
      music: 'AUTO',
      soundEffects: true,
      autopilot: false,
    });
    await t.prisma.contentItem.update({ where: { id: item.body.id }, data: { brief: {} } });
    const read = await agent.get(`/api/v1/content-items/${item.body.id}`).expect(200);
    expect(read.body.brief.music).toBe('AUTO');
  });

  it('stores each mode with its brief and enforces what the mode needs', async () => {
    const photo = await asset(ownerId);
    const clip = await asset(ownerId, { kind: 'VIDEO', mimeType: 'video/mp4' });

    const footage = await post(`/projects/${projectId}/content-items`, {
      title: 'Trip',
      mode: 'FOOTAGE',
      brief: { assetIds: [photo, clip], durationSec: 20, music: 'UPBEAT', autopilot: true },
    }).expect(201);
    expect(footage.body).toMatchObject({
      mode: 'FOOTAGE',
      brief: { assetIds: [photo, clip], durationSec: 20, music: 'UPBEAT', autopilot: true },
    });

    const fails = async (body: object, path: string) => {
      const r = await post(`/projects/${projectId}/content-items`, { title: 'X', ...body }).expect(
        400,
      );
      expect((r.body.details as { path: string }[]).map((d) => d.path)).toContain(path);
    };
    await fails({ mode: 'FOOTAGE', brief: {} }, 'brief.assetIds');
    await fails({ mode: 'EXACT_BRIEF', brief: { script: '' } }, 'brief.script');
    await fails({ mode: 'PRODUCT', brief: {} }, 'brief.product');
    await fails({ mode: 'FOOTAGE', brief: { assetIds: [photo, photo] } }, 'brief.assetIds');
    await fails(
      { mode: 'IDEA', brief: { reference: { url: 'javascript:alert(1)' } } },
      'brief.reference.url',
    );
    await fails({ mode: 'IDEA', brief: { unknown: true } }, 'brief');

    const product = await post(`/projects/${projectId}/content-items`, {
      title: 'Volt X',
      mode: 'PRODUCT',
      brief: {
        product: {
          name: 'Volt X',
          highlights: ['Range of 120 km on one charge'],
          ctaUrl: 'https://example.com/volt',
        },
      },
    }).expect(201);
    expect(product.body.brief.product).toEqual({
      name: 'Volt X',
      brand: '',
      highlights: ['Range of 120 km on one charge'],
      price: '',
      ctaUrl: 'https://example.com/volt',
    });
  });

  it("refuses another owner's, deleted, unfinished or audio assets in a brief", async () => {
    const other = await createUser(t.prisma, 'other@example.com');
    const bad = [
      await asset(other.id),
      await asset(ownerId, { status: 'DELETED', deletedAt: new Date() }),
      await asset(ownerId, { status: 'PENDING_UPLOAD' }),
      await asset(ownerId, { kind: 'AUDIO', mimeType: 'audio/wav' }),
    ];
    for (const id of bad) {
      const r = await post(`/projects/${projectId}/content-items`, {
        title: 'X',
        mode: 'FOOTAGE',
        brief: { assetIds: [id] },
      }).expect(400);
      expect(r.body.details[0].path).toBe('brief.assetIds');
    }
    expect(await t.prisma.contentItem.count()).toBe(0);
  });

  it("accepts only the owner's own ready video as a reference edit (P24-03)", async () => {
    const other = await createUser(t.prisma, 'other@example.com');
    const img = await asset(ownerId);
    const video = await asset(ownerId, { kind: 'VIDEO', mimeType: 'video/mp4' });
    for (const id of [img, await asset(other.id, { kind: 'VIDEO', mimeType: 'video/mp4' })]) {
      const r = await post(`/projects/${projectId}/content-items`, {
        title: 'X',
        mode: 'FOOTAGE',
        brief: { assetIds: [img], reference: { assetId: id } },
      }).expect(400);
      expect(r.body.details[0].path).toBe('brief.reference.assetId');
    }
    const ok = await post(`/projects/${projectId}/content-items`, {
      title: 'Beach montage',
      mode: 'FOOTAGE',
      brief: { assetIds: [img], reference: { assetId: video } },
    }).expect(201);
    expect(ok.body.brief.reference).toEqual({ url: null, notes: '', assetId: video });
  });

  it('updates mode and brief together and checks the result', async () => {
    const item = await post(`/projects/${projectId}/content-items`, { title: 'X' }).expect(201);
    const url = `/content-items/${item.body.id}`;
    // Switching to EXACT_BRIEF needs a script, whether it is already stored or sent now.
    await patch(url, { mode: 'EXACT_BRIEF' }).expect(400);
    const ok = await patch(url, {
      mode: 'EXACT_BRIEF',
      brief: { script: 'Line one.\nLine two.' },
    }).expect(200);
    expect(ok.body).toMatchObject({
      mode: 'EXACT_BRIEF',
      brief: { script: 'Line one.\nLine two.' },
    });
    // A title-only change does not re-check the brief.
    await patch(url, { title: 'Y' }).expect(200);
  });

  it('reads the mode and brief from a chat request', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    const sent = await post(`/conversations/${conv.body.id}/messages`, {
      content:
        'Make a 30 second nursery rhyme for toddlers about brushing teeth, in the style of https://www.youtube.com/watch?v=abc',
    }).expect(202);
    const m = await t.prisma.message.findUniqueOrThrow({ where: { id: sent.body.message.id } });
    const reply = await t.prisma.message.create({
      data: {
        ownerId,
        conversationId: m.conversationId,
        role: 'ASSISTANT',
        content: 'ok',
        replyToId: m.id,
        intent: {
          summary: 'A rhyme',
          topic: 'brushing teeth',
          title: 'Brushing teeth rhyme',
          contentType: 'FICTIONAL',
          category: 'CHILDRENS_EDUCATION',
          entities: [],
          audience: { description: 'Toddlers', ageMin: 2, ageMax: 4 },
          language: 'en',
          durationSec: 30,
          deliverables: ['SHORT_VIDEO'],
          riskLevel: 'LOW',
          riskSignals: ['MINORS'],
          factualClaimsExpected: false,
          needsClarification: false,
          clarifyingQuestions: [],
        },
      },
    });
    const item = await post(
      `/conversations/${conv.body.id}/messages/${reply.id}/content-item`,
    ).expect(201);
    const stored = await t.prisma.contentItem.findUniqueOrThrow({ where: { id: item.body.id } });
    expect(stored.mode).toBe('KIDS_RHYME');
    expect(stored.brief).toMatchObject({
      durationSec: 30,
      reference: { url: 'https://www.youtube.com/watch?v=abc', notes: '' },
    });
  });
});
