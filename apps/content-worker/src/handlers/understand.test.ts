import { createMockLlm, LlmError, MockLlmAdapter } from '@uvs/ai-core';
import { createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import type { Job } from '@uvs/queue';
import type { UnderstandJobPayload } from '@uvs/validation';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createUnderstandHandler } from './understand.js';

const logger = createLogger({ service: 'test', level: 'silent' });
let prisma: PrismaClient;

async function resetDb() {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.includes('_test')) throw new Error('Refusing to reset a non-test database');
  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`,
  );
  await prisma.$executeRawUnsafe(
    `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`,
  );
}

async function seed(content: string, opts: { linkItem?: boolean } = {}) {
  const user = await prisma.user.create({
    data: { email: `u${String(Date.now())}@x.test`, passwordHash: 'x', displayName: 'U' },
  });
  const project = await prisma.project.create({
    data: { ownerId: user.id, name: 'P', category: 'OTHER', languages: ['en', 'ne'] },
  });
  const item = opts.linkItem
    ? await prisma.contentItem.create({
        data: { ownerId: user.id, projectId: project.id, title: 'Draft', category: 'OTHER' },
      })
    : null;
  const conversation = await prisma.conversation.create({
    data: { ownerId: user.id, projectId: project.id, title: 't', contentItemId: item?.id ?? null },
  });
  const message = await prisma.message.create({
    data: { ownerId: user.id, conversationId: conversation.id, role: 'USER', content },
  });
  const gj = await prisma.generationJob.create({
    data: {
      ownerId: user.id,
      type: 'content.understand',
      entityType: 'message',
      entityId: message.id,
      correlationId: 'c1',
    },
  });
  const data: UnderstandJobPayload = {
    schemaVersion: 1,
    correlationId: 'c1',
    ownerId: user.id,
    entityId: message.id,
    generationJobId: gj.id,
    data: { conversationId: conversation.id, messageId: message.id },
  };
  return { user, project, item, conversation, message, gj, data };
}

const fakeJob = (data: UnderstandJobPayload, attemptsMade = 0) =>
  ({
    data,
    attemptsMade,
    opts: { attempts: 3 },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;

describe('content.understand handler', () => {
  beforeAll(() => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(resetDb);

  it('writes an assistant reply with validated intent and completes the job', async () => {
    const s = await seed('Why do cats purr? 60 seconds for kids ages 6-8', { linkItem: true });
    const handler = createUnderstandHandler({ prisma, llm: createMockLlm(), logger });
    await handler(fakeJob(s.data), undefined);

    const reply = await prisma.message.findUniqueOrThrow({ where: { replyToId: s.message.id } });
    expect(reply.role).toBe('ASSISTANT');
    expect(reply.intent).toMatchObject({
      category: 'ANIMALS_NATURE',
      durationSec: 60,
      riskLevel: 'MEDIUM',
    });
    expect(reply.usage).toMatchObject({ provider: 'mock' });
    const gj = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect(gj).toMatchObject({ status: 'SUCCEEDED', progress: 100, provider: 'mock', attempts: 1 });
    const item = await prisma.contentItem.findUniqueOrThrow({ where: { id: s.item?.id ?? '' } });
    expect(item).toMatchObject({
      contentType: 'FACTUAL',
      category: 'ANIMALS_NATURE',
      riskLevel: 'MEDIUM',
    });
  });

  it('makes the language a request is written in lead on the item, keeping the others', async () => {
    const s = await seed('एउटा जादुई भालुको कथा जो उड्न चाहन्छ', { linkItem: true });
    await prisma.contentItem.update({
      where: { id: s.item?.id ?? '' },
      data: { languages: ['en'] },
    });
    await createUnderstandHandler({ prisma, llm: createMockLlm(), logger })(
      fakeJob(s.data),
      undefined,
    );
    const item = await prisma.contentItem.findUniqueOrThrow({ where: { id: s.item?.id ?? '' } });
    expect(item).toMatchObject({ contentType: 'FICTIONAL', languages: ['ne', 'en'] });

    // An English request in an English project leaves a chosen language order alone.
    const e = await seed('A bedtime story about a brave owl', { linkItem: true });
    await prisma.contentItem.update({
      where: { id: e.item?.id ?? '' },
      data: { languages: ['ne', 'en'] },
    });
    await createUnderstandHandler({ prisma, llm: createMockLlm(), logger })(
      fakeJob(e.data),
      undefined,
    );
    expect(
      (await prisma.contentItem.findUniqueOrThrow({ where: { id: e.item?.id ?? '' } })).languages,
    ).toEqual(['ne', 'en']);
  });

  it('is idempotent when the job is delivered twice', async () => {
    const s = await seed('How do volcanoes erupt?');
    const handler = createUnderstandHandler({ prisma, llm: createMockLlm(), logger });
    await handler(fakeJob(s.data), undefined);
    await prisma.generationJob.update({ where: { id: s.gj.id }, data: { status: 'RUNNING' } });
    await handler(fakeJob(s.data), undefined);
    expect(await prisma.message.count({ where: { role: 'ASSISTANT' } })).toBe(1);
  });

  it('marks the linked item as needing clarification for vague requests', async () => {
    const s = await seed('make a video', { linkItem: true });
    await createUnderstandHandler({ prisma, llm: createMockLlm(), logger })(
      fakeJob(s.data),
      undefined,
    );
    expect(
      (await prisma.contentItem.findUniqueOrThrow({ where: { id: s.item?.id ?? '' } })).status,
    ).toBe('NEEDS_CLARIFICATION');
  });

  it('skips cancelled jobs without calling the model', async () => {
    const s = await seed('Why is the sky blue?');
    await prisma.generationJob.update({ where: { id: s.gj.id }, data: { status: 'CANCELLED' } });
    const llm = createMockLlm();
    await createUnderstandHandler({ prisma, llm, logger })(fakeJob(s.data), undefined);
    expect(llm.calls).toHaveLength(0);
  });

  it('fails without retry on a non-retryable provider error, storing a safe message', async () => {
    const s = await seed('Why is the sky blue?');
    const llm = new MockLlmAdapter({});
    llm.generateStructured = () =>
      Promise.reject(new LlmError('AI provider rejected the credentials', false, 401));
    await expect(
      createUnderstandHandler({ prisma, llm, logger })(fakeJob(s.data), undefined),
    ).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });
    expect(await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).toMatchObject({
      status: 'FAILED',
      error: 'AI provider rejected the credentials',
    });
  });

  it('keeps the job running between retryable attempts and fails on the last one', async () => {
    const s = await seed('Why is the sky blue?');
    const llm = new MockLlmAdapter({});
    llm.generateStructured = () =>
      Promise.reject(new LlmError('AI provider rate limit reached', true, 429));
    const handler = createUnderstandHandler({ prisma, llm, logger });
    await expect(handler(fakeJob(s.data, 0), undefined)).rejects.toThrow('rate limit');
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'RUNNING',
    );
    await expect(handler(fakeJob(s.data, 2), undefined)).rejects.toThrow('rate limit');
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'FAILED',
    );
  });

  it('rejects payloads for another owner', async () => {
    const s = await seed('Why is the sky blue?');
    const other = await seed('Another');
    const handler = createUnderstandHandler({ prisma, llm: createMockLlm(), logger });
    const result = await handler(fakeJob({ ...s.data, ownerId: other.user.id }), undefined);
    expect(result).toEqual({ skipped: 'missing' });
    expect(await prisma.message.count({ where: { role: 'ASSISTANT' } })).toBe(0);
  });
});
