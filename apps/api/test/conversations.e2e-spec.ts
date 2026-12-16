import type { Prisma } from '@uvs/database';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

const intent = (over: Record<string, unknown> = {}) => ({
  summary: 'A factual video about why cats purr.',
  topic: 'why cats purr',
  title: 'Why cats purr',
  contentType: 'FACTUAL',
  category: 'ANIMALS_NATURE',
  entities: [],
  audience: { description: 'General audience', ageMin: null, ageMax: null },
  language: 'en',
  durationSec: 60,
  deliverables: ['SHORT_VIDEO'],
  riskLevel: 'LOW',
  riskSignals: [],
  factualClaimsExpected: true,
  needsClarification: false,
  clarifyingQuestions: [],
  ...over,
});

describe('Project chat (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let projectId: string;
  let ownerId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);

  /** Stand-in for the content worker: append the assistant reply and finish the job. */
  async function workerReplies(messageId: string, i: Record<string, unknown>) {
    const m = await t.prisma.message.findUniqueOrThrow({ where: { id: messageId } });
    await t.prisma.message.create({
      data: {
        ownerId: m.ownerId,
        conversationId: m.conversationId,
        role: 'ASSISTANT',
        content: 'ok',
        intent: i as Prisma.InputJsonObject,
        replyToId: m.id,
      },
    });
    await t.prisma.generationJob.updateMany({
      where: { entityId: m.id },
      data: { status: 'SUCCEEDED', progress: 100 },
    });
    const reply = await t.prisma.message.findUniqueOrThrow({ where: { replyToId: m.id } });
    return reply.id;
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
    t.queue.failing = false;
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
    projectId = (
      await post('/projects', { name: 'Cat Facts', category: 'ANIMALS_NATURE' }).expect(201)
    ).body.id;
  });

  it('queues analysis with a versioned payload and returns 202', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    expect(conv.body.title).toBe('New conversation');
    const res = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'Why do cats purr?',
      language: 'en',
      durationSec: 45,
      attachments: [
        { name: 'notes.txt', mimeType: 'text/plain', text: 'Purring happens at 25-150 Hz.' },
      ],
    }).expect(202);
    expect(res.body.job).toMatchObject({
      status: 'QUEUED',
      type: 'content.understand',
      entityType: 'message',
    });
    expect(res.body.message.attachments).toEqual([
      { name: 'notes.txt', mimeType: 'text/plain', size: 29 },
    ]);
    expect(t.queue.jobs).toHaveLength(1);
    expect(t.queue.jobs[0]).toMatchObject({
      queue: 'content',
      name: 'content.understand',
      payload: {
        schemaVersion: 1,
        ownerId,
        entityId: res.body.message.id,
        generationJobId: res.body.job.id,
        data: { conversationId: conv.body.id, messageId: res.body.message.id },
      },
    });
    // Payloads carry ids only: no message text, attachments or secrets.
    expect(JSON.stringify(t.queue.jobs[0]?.payload)).not.toContain('Purring');

    const detail = await get(`/conversations/${conv.body.id}`).expect(200);
    expect(detail.body.title).toBe('Why do cats purr?');
    expect(detail.body.messages[0]).toMatchObject({
      role: 'USER',
      preferences: { language: 'en', durationSec: 45 },
    });
    expect(detail.body.messages[0].job.status).toBe('QUEUED');
  });

  it('serialises messages while analysis is running', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    const first = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'Make a video',
    }).expect(202);
    const busy = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'About bees',
    }).expect(409);
    expect(busy.body.code).toBe('ANALYSIS_IN_PROGRESS');
    await workerReplies(
      first.body.message.id,
      intent({ needsClarification: true, topic: '', clarifyingQuestions: ['What topic?'] }),
    );
    await post(`/conversations/${conv.body.id}/messages`, { content: 'About bees' }).expect(202);
    const detail = await get(`/conversations/${conv.body.id}`).expect(200);
    expect(detail.body.messages.map((m: { role: string }) => m.role)).toEqual([
      'USER',
      'ASSISTANT',
      'USER',
    ]);
    expect(detail.body.messages[1].intent.clarifyingQuestions).toEqual(['What topic?']);
  });

  it('validates messages and attachments', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    await post(`/conversations/${conv.body.id}/messages`, { content: '   ' }).expect(400);
    await post(`/conversations/${conv.body.id}/messages`, { content: 'x', durationSec: 5 }).expect(
      400,
    );
    await post(`/conversations/${conv.body.id}/messages`, {
      content: 'x',
      attachments: [{ name: 'a.exe', mimeType: 'application/octet-stream', text: 'MZ' }],
    }).expect(400);
    const four = Array.from({ length: 4 }, (_, i) => ({
      name: `${String(i)}.txt`,
      mimeType: 'text/plain',
      text: 'a',
    }));
    await post(`/conversations/${conv.body.id}/messages`, {
      content: 'x',
      attachments: four,
    }).expect(400);
  });

  it('creates a content item from a confirmed intent and links the conversation', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    const sent = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'Why do cats purr? 60s',
    }).expect(202);
    const replyId = await workerReplies(sent.body.message.id, intent({ riskLevel: 'MEDIUM' }));
    const item = await post(
      `/conversations/${conv.body.id}/messages/${replyId}/content-item`,
    ).expect(201);
    expect(item.body).toMatchObject({
      title: 'Why cats purr',
      prompt: 'Why do cats purr? 60s',
      topic: 'why cats purr',
      contentType: 'FACTUAL',
      riskLevel: 'MEDIUM',
      projectId,
    });
    expect((await get(`/conversations/${conv.body.id}`)).body.contentItemId).toBe(item.body.id);
    // The user message itself cannot be turned into an item.
    await post(
      `/conversations/${conv.body.id}/messages/${sent.body.message.id}/content-item`,
    ).expect(404);
  });

  it('makes one item per reply, even when Create is pressed again or twice at once (QA)', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    const sent = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'Why do cats purr? 60s',
    }).expect(202);
    const replyId = await workerReplies(sent.body.message.id, intent());
    const url = `/conversations/${conv.body.id}/messages/${replyId}/content-item`;
    const [a, b] = await Promise.all([post(url), post(url)]);
    expect(a.body.id).toBe(b.body.id);
    // After a reload: the same item again, and the reply says which item it made.
    expect((await post(url)).body.id).toBe(a.body.id);
    expect(await t.prisma.contentItem.count({ where: { sourceMessageId: replyId } })).toBe(1);
    const detail = await get(`/conversations/${conv.body.id}`).expect(200);
    const reply = (detail.body.messages as { id: string; contentItemId: string | null }[]).find(
      (m) => m.id === replyId,
    );
    expect(reply?.contentItemId).toBe(a.body.id);
  });

  it('refuses to create an item while clarification is needed', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    const sent = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'something',
    }).expect(202);
    const replyId = await workerReplies(
      sent.body.message.id,
      intent({ needsClarification: true, topic: '' }),
    );
    const res = await post(
      `/conversations/${conv.body.id}/messages/${replyId}/content-item`,
    ).expect(409);
    expect(res.body.code).toBe('NEEDS_CLARIFICATION');
  });

  it('marks the job failed and returns 503 when the queue is down, then allows retry', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    t.queue.failing = true;
    const res = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'Why do cats purr?',
    }).expect(503);
    expect(res.body.code).toBe('QUEUE_UNAVAILABLE');
    const detail = await get(`/conversations/${conv.body.id}`).expect(200);
    const msg = detail.body.messages[0];
    expect(msg.job.status).toBe('FAILED');
    t.queue.failing = false;
    const retry = await post(`/conversations/${conv.body.id}/messages/${msg.id}/retry`).expect(202);
    expect(retry.body.status).toBe('QUEUED');
    await post(`/conversations/${conv.body.id}/messages/${msg.id}/retry`).expect(409);
  });

  it('streams job progress over SSE until the job finishes', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    const sent = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'Why do cats purr?',
    }).expect(202);
    setTimeout(() => {
      void workerReplies(sent.body.message.id, intent());
    }, 300);
    const res = await get(`/jobs/${sent.body.job.id}/events`)
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c: Buffer) => (data += c.toString()));
        r.on('end', () => {
          cb(null, data);
        });
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = String(res.body)
      .split('\n\n')
      .filter((e) => e.startsWith('event: job'))
      .map((e) => JSON.parse(e.split('data: ')[1] ?? '{}') as { status: string });
    expect(events[0]?.status).toBe('QUEUED');
    expect(events.at(-1)?.status).toBe('SUCCEEDED');
  });

  it('scopes conversations to their project and owner', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    const sent = await post(`/conversations/${conv.body.id}/messages`, {
      content: 'Why do cats purr?',
    }).expect(202);
    const other = (await post('/projects', { name: 'Other', category: 'OTHER' }).expect(201)).body
      .id;
    expect((await get(`/projects/${other}/conversations`)).body.total).toBe(0);
    expect((await get(`/projects/${projectId}/conversations`)).body.items[0]).toMatchObject({
      id: conv.body.id,
      messageCount: 1,
    });

    await createUser(t.prisma, 'other@example.com');
    const o = await loginAgent(t.app, 'other@example.com');
    await o.agent.get(`/api/v1/conversations/${conv.body.id}`).expect(404);
    await o.agent.get(`/api/v1/projects/${projectId}/conversations`).expect(404);
    await o.agent.get(`/api/v1/jobs/${sent.body.job.id}/events`).expect(404);
    await o.agent
      .post(`/api/v1/conversations/${conv.body.id}/messages`)
      .set('x-csrf-token', o.csrf)
      .send({ content: 'hi' })
      .expect(404);
    await o.agent
      .post(`/api/v1/projects/${projectId}/conversations`)
      .set('x-csrf-token', o.csrf)
      .send({})
      .expect(404);
  });

  it('rejects chat in archived projects', async () => {
    const conv = await post(`/projects/${projectId}/conversations`).expect(201);
    await agent.delete(`/api/v1/projects/${projectId}`).set('x-csrf-token', csrf).expect(200);
    const res = await post(`/conversations/${conv.body.id}/messages`, { content: 'hi' }).expect(
      409,
    );
    expect(res.body.code).toBe('PROJECT_ARCHIVED');
  });
  it('classifies a form-made item through the same understanding job (no manual type)', async () => {
    const item = (
      await post(`/projects/${projectId}/content-items`, {
        title: 'The brave little turtle',
        prompt: 'A bedtime story about a turtle who learns to swim.',
      }).expect(201)
    ).body;
    expect(item.contentType).toBeNull();
    // The content type cannot be set by hand.
    await agent
      .patch(`/api/v1/content-items/${item.id}`)
      .set('x-csrf-token', csrf)
      .send({ contentType: 'FICTIONAL' })
      .expect(400);

    const res = (await post(`/content-items/${item.id}/classify`).expect(202)).body;
    expect(res.message.content).toBe(
      'The brave little turtle\n\nA bedtime story about a turtle who learns to swim.',
    );
    expect(t.queue.jobs.map((j) => j.name)).toEqual(['content.understand']);
    const conv = await t.prisma.conversation.findUniqueOrThrow({
      where: { id: res.conversationId },
    });
    expect(conv.contentItemId).toBe(item.id);
    // One analysis at a time; the same conversation is reused.
    await post(`/content-items/${item.id}/classify`).expect(409);
    await workerReplies(res.message.id, intent({ contentType: 'FICTIONAL' }));
    const again = (await post(`/content-items/${item.id}/classify`).expect(202)).body;
    expect(again.conversationId).toBe(res.conversationId);

    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    await other.agent
      .post(`/api/v1/content-items/${item.id}/classify`)
      .set('x-csrf-token', other.csrf)
      .expect(404);
  });
});
