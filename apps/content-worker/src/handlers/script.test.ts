import { createMockLlm, MockLlmAdapter, SCRIPT_SCHEMA_NAME } from '@uvs/ai-core';
import { createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import type { Job } from '@uvs/queue';
import type { ScriptJobPayload } from '@uvs/validation';
import { claimsHash, PLATFORM_RULES } from '@uvs/verification-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createScriptHandler } from './script.js';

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

const FACT = 'Cats purr at frequencies between 25 and 150 hertz.';

async function seed(opts: { contentType?: 'FACTUAL' | 'FICTIONAL'; passed?: boolean } = {}) {
  const user = await prisma.user.create({
    data: { email: `u${String(Date.now())}@x.test`, passwordHash: 'x', displayName: 'U' },
  });
  const project = await prisma.project.create({
    data: { ownerId: user.id, name: 'P', category: 'ANIMALS_NATURE', languages: ['en', 'ne'] },
  });
  const item = await prisma.contentItem.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      title: 'Why cats purr',
      topic: 'cat purring',
      category: 'ANIMALS_NATURE',
      contentType: opts.contentType ?? 'FACTUAL',
      status: 'SCRIPTING',
    },
  });
  const ctx = await prisma.contextSnapshot.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      contentItemId: item.id,
      purpose: 'script',
      platformVersion: 'p',
      layers: [],
      context: {
        rules: PLATFORM_RULES,
        defaults: {
          channelName: 'Cat Facts',
          durationSec: 45,
          visualStyle: 'watercolor',
          tone: 'warm',
        },
        audience: null,
      },
      hash: 'h',
    },
  });
  const report = await prisma.researchReport.create({
    data: {
      ownerId: user.id,
      contentItemId: item.id,
      status: 'COMPLETED',
      topic: 'cat purring',
      riskLevel: 'LOW',
      plan: {},
    },
  });
  const claim = await prisma.factClaim.create({
    data: {
      ownerId: user.id,
      reportId: report.id,
      researchSnapshotId: report.id,
      text: FACT,
      normalized: 'x',
      status: 'VERIFIED',
      autoStatus: 'VERIFIED',
      reasons: [],
      riskLevel: 'LOW',
    },
  });
  const vs = await prisma.verificationSnapshot.create({
    data: {
      ownerId: user.id,
      reportId: report.id,
      contentItemId: item.id,
      researchSnapshotId: report.id,
      version: 1,
      claims: [{ id: claim.id, text: FACT, type: 'FACTUAL', status: 'VERIFIED', removed: false }],
      claimsHash: claimsHash([claim]),
      policyVersion: 'v',
      passed: opts.passed ?? true,
      issues: [],
    },
  });
  const gj = await prisma.generationJob.create({
    data: {
      ownerId: user.id,
      type: 'content.script',
      entityType: 'content_item_script',
      entityId: item.id,
      correlationId: 'c',
    },
  });
  const data: ScriptJobPayload = {
    schemaVersion: 1,
    correlationId: 'c',
    ownerId: user.id,
    entityId: item.id,
    generationJobId: gj.id,
    data: {
      contentItemId: item.id,
      contextSnapshotId: ctx.id,
      languages: ['en', 'ne'],
      verificationSnapshotId: opts.contentType === 'FICTIONAL' ? null : vs.id,
      instructions: '',
    },
  };
  return { user, item, claim, vs, gj, data };
}

const fakeJob = (data: unknown) =>
  ({
    data,
    attemptsMade: 0,
    opts: { attempts: 2 },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;

describe('content.script handler (P07-BE-02..06)', () => {
  beforeAll(() => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(resetDb);

  it('writes English, translates to Nepali, and links factual scenes to claims (AC-07.2/3/4)', async () => {
    const s = await seed();
    await createScriptHandler({ prisma, llm: createMockLlm(), logger })(fakeJob(s.data), undefined);

    const versions = await prisma.scriptVersion.findMany({
      include: { script: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(versions.map((v) => [v.language, v.origin, v.version])).toEqual([
      ['en', 'GENERATED', 1],
      ['ne', 'TRANSLATED', 1],
    ]);
    const [en, ne] = versions;
    expect(en?.claimIds).toEqual([s.claim.id]);
    expect(en?.traceable).toBe(true);
    expect(en?.contextHash).toMatch(/^[0-9a-f]{64}$/);
    expect(en?.verificationSnapshotId).toBe(s.vs.id);
    expect(Math.abs((en?.durationSec ?? 0) - 45)).toBeLessThanOrEqual(5);
    expect(ne?.parentVersionId).toBe(en?.id);
    expect(ne?.needsReview).toBe(true);
    expect(ne?.notes[0]).toMatch(/translation/);
    expect(ne?.claimIds).toEqual(en?.claimIds);
    expect(en?.script.id).not.toBe(ne?.script.id); // separately versioned per language
    // Model use is attributed to the job and project: one write, one translation (AC-13.3).
    const usage = await prisma.usageEvent.findMany({ where: { generationJobId: s.gj.id } });
    expect(usage).toHaveLength(2);
    expect(usage.every((u) => u.kind === 'LLM' && u.unit === 'tokens' && u.quantity > 0)).toBe(
      true,
    );
    expect(usage[0]?.projectId).toBeTruthy();
    expect(Number(usage[0]?.costUsd)).toBe(0); // the mock provider is free
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'SUCCEEDED',
    );
  });

  it('never overwrites: regenerating adds version 2 (P07-QA-03)', async () => {
    const s = await seed();
    const handler = createScriptHandler({ prisma, llm: createMockLlm(), logger });
    await handler(fakeJob(s.data), undefined);
    const first = await prisma.scriptVersion.findFirstOrThrow({ where: { language: 'en' } });
    const gj2 = await prisma.generationJob.create({
      data: {
        ownerId: s.user.id,
        type: 'content.script',
        entityType: 'content_item_script',
        entityId: s.item.id,
        correlationId: 'c2',
      },
    });
    await handler(fakeJob({ ...s.data, generationJobId: gj2.id }), undefined);
    const en = await prisma.scriptVersion.findMany({
      where: { language: 'en' },
      orderBy: { version: 'asc' },
    });
    expect(en.map((v) => v.version)).toEqual([1, 2]);
    expect(en[0]?.contentHash).toBe(first.contentHash);
    expect(en[0]?.id).toBe(first.id);
  });

  it('refuses to run when verification failed or went stale (AC-07.1)', async () => {
    const s = await seed({ passed: false });
    const llm = createMockLlm();
    await expect(
      createScriptHandler({ prisma, llm, logger })(fakeJob(s.data), undefined),
    ).rejects.toThrow(/Verification/);
    expect(llm.calls).toHaveLength(0);

    const t = await seed();
    await prisma.factClaim.update({ where: { id: t.claim.id }, data: { removed: true } });
    await expect(
      createScriptHandler({ prisma, llm, logger })(fakeJob(t.data), undefined),
    ).rejects.toThrow(/out of date/);
    expect(llm.calls).toHaveLength(0);
  });

  it('takes the fictional path without claims but still runs checks', async () => {
    const s = await seed({ contentType: 'FICTIONAL' });
    await createScriptHandler({ prisma, llm: createMockLlm(), logger })(
      fakeJob({ ...s.data, data: { ...s.data.data, languages: ['en'] } }),
      undefined,
    );
    const v = await prisma.scriptVersion.findFirstOrThrow({});
    expect(v.claimIds).toEqual([]);
    expect(v.verificationSnapshotId).toBeNull();
    expect(v.traceable).toBe(true);
  });

  it('fails without storing when the model cites a claim it was not given', async () => {
    const s = await seed();
    const real = createMockLlm();
    const bad = new MockLlmAdapter({
      [SCRIPT_SCHEMA_NAME]: (req) => {
        const out = (
          real as unknown as {
            responders: Record<string, (r: unknown) => { scenes: { claimIds: string[] }[] }>;
          }
        ).responders[SCRIPT_SCHEMA_NAME]!(req);
        out.scenes[2]!.claimIds = ['00000000-0000-0000-0000-000000000000'];
        return out;
      },
    });
    await expect(
      createScriptHandler({ prisma, llm: bad, logger })(fakeJob(s.data), undefined),
    ).rejects.toThrow(/unknown claim/);
    expect(await prisma.scriptVersion.count()).toBe(0);
  });
});
