import { createPrismaClient, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import type { Job } from '@uvs/queue';
import type { VerificationJobPayload } from '@uvs/validation';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createVerifyHandler } from './verify.js';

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

const policyContext = {
  rules: {
    verification: {
      requireForFactual: true,
      minSourcesPerClaim: 1,
      minIndependentSourcesHighRisk: 2,
      maxSourceAgeDays: null,
      humanReviewRiskLevels: ['CRITICAL'],
    },
  },
};

async function seed(contentType: 'FACTUAL' | 'FICTIONAL' = 'FACTUAL') {
  const user = await prisma.user.create({
    data: { email: `u${String(Date.now())}@x.test`, passwordHash: 'x', displayName: 'U' },
  });
  const project = await prisma.project.create({
    data: { ownerId: user.id, name: 'P', category: 'ANIMALS_NATURE' },
  });
  const item = await prisma.contentItem.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      title: 'Why cats purr',
      category: 'ANIMALS_NATURE',
      contentType,
      status: 'VERIFYING',
    },
  });
  const ctx = await prisma.contextSnapshot.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      contentItemId: item.id,
      purpose: 'research',
      platformVersion: 'p',
      layers: [],
      context: policyContext,
      hash: 'h',
    },
  });
  const report = await prisma.researchReport.create({
    data: {
      ownerId: user.id,
      contentItemId: item.id,
      contextSnapshotId: ctx.id,
      status: 'COMPLETED',
      topic: 'cat purring',
      riskLevel: 'LOW',
      plan: {},
    },
  });
  const mk = (url: string, site: string, excerpts: string[]) =>
    prisma.source.create({
      data: {
        ownerId: user.id,
        reportId: report.id,
        url,
        normalizedUrl: url,
        fingerprint: url,
        site,
        retrievedAt: new Date(),
        status: 'OK',
        excerpts,
        query: 'q',
        provider: 'static',
        duplicates: [],
      },
    });
  const a = await mk('a', 'wikipedia.org', [
    'Domestic cats purr at frequencies between 25 and 150 hertz.',
    'Purring is produced by the laryngeal muscles of the cat.',
  ]);
  const b = await mk('b', 'si.edu', ['Cats purr at frequencies between 25 and 150 hertz.']);
  const frozen = [a, b].map((s) => ({
    id: s.id,
    site: s.site,
    status: s.status,
    flagged: false,
    excerpts: s.excerpts,
  }));
  const rs = await prisma.researchSnapshot.create({
    data: {
      ownerId: user.id,
      reportId: report.id,
      version: 1,
      sources: frozen,
      summary: {},
      hash: 'h1',
    },
  });
  const gj = await prisma.generationJob.create({
    data: {
      ownerId: user.id,
      type: 'verification.run',
      entityType: 'research_report',
      entityId: report.id,
      correlationId: 'c',
    },
  });
  const data: VerificationJobPayload = {
    schemaVersion: 1,
    correlationId: 'c',
    ownerId: user.id,
    entityId: report.id,
    generationJobId: gj.id,
    data: { reportId: report.id, researchSnapshotId: rs.id },
  };
  return { user, item, report, rs, gj, data, frozen };
}

const fakeJob = (data: unknown) =>
  ({
    data,
    attemptsMade: 0,
    opts: { attempts: 2 },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;

describe('verification.run handler (P06-BE-02..05)', () => {
  beforeAll(() => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(resetDb);

  it('extracts claims from the snapshot, links evidence and logs each decision (AC-06.1)', async () => {
    const s = await seed();
    await createVerifyHandler({ prisma, logger })(fakeJob(s.data), undefined);

    const claims = await prisma.factClaim.findMany({
      where: { reportId: s.report.id },
      include: { evidence: true, reviews: true },
    });
    expect(claims.length).toBe(2); // the two frequency sentences merge into one claim
    for (const c of claims) {
      expect(c.status).toBe('VERIFIED');
      expect(c.researchSnapshotId).toBe(s.rs.id);
      expect(c.evidence.length).toBeGreaterThan(0);
      expect(c.reviews[0]).toMatchObject({
        reviewerType: 'SYSTEM',
        decision: 'EVALUATED',
        policyVersion: expect.stringMatching(/^verification-/) as unknown,
      });
      // Evidence is a verbatim sentence from a stored source.
      const all = s.frozen.flatMap((f) => f.excerpts).join(' ');
      for (const e of c.evidence) expect(all).toContain(e.excerpt);
    }
    const job = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect(job.status).toBe('SUCCEEDED');
    expect((await prisma.contentItem.findUniqueOrThrow({ where: { id: s.item.id } })).status).toBe(
      'DRAFT',
    );
  });

  it('keeps human decisions while evidence is unchanged and resets them when it changes (P06-BE-07)', async () => {
    const s = await seed();
    const manual = await prisma.factClaim.create({
      data: {
        ownerId: s.user.id,
        reportId: s.report.id,
        researchSnapshotId: s.rs.id,
        text: 'Cats sleep about 15 hours a day.',
        normalized: 'x',
        origin: 'MANUAL',
        status: 'VERIFIED', // a human approved it
        autoStatus: 'UNVERIFIED',
        reasons: [],
        riskLevel: 'LOW',
      },
    });
    const handler = createVerifyHandler({ prisma, logger });
    await handler(fakeJob(s.data), undefined);
    expect((await prisma.factClaim.findUniqueOrThrow({ where: { id: manual.id } })).status).toBe(
      'VERIFIED',
    );

    const rs2 = await prisma.researchSnapshot.create({
      data: {
        ownerId: s.user.id,
        reportId: s.report.id,
        version: 2,
        sources: s.frozen,
        summary: {},
        hash: 'h2',
      },
    });
    const gj2 = await prisma.generationJob.create({
      data: {
        ownerId: s.user.id,
        type: 'verification.run',
        entityType: 'research_report',
        entityId: s.report.id,
        correlationId: 'c2',
      },
    });
    await handler(
      fakeJob({
        ...s.data,
        generationJobId: gj2.id,
        data: { ...s.data.data, researchSnapshotId: rs2.id },
      }),
      undefined,
    );
    const after = await prisma.factClaim.findUniqueOrThrow({
      where: { id: manual.id },
      include: { reviews: { orderBy: { createdAt: 'desc' } } },
    });
    expect(after.status).toBe('UNVERIFIED');
    expect(after.reviews[0]?.rationale).toMatch(/Evidence changed/);
    // No duplicates on re-run.
    expect(await prisma.factClaim.count({ where: { reportId: s.report.id } })).toBe(3);
  });

  it('does not extract factual claims for fictional content (AC-06.4)', async () => {
    const s = await seed('FICTIONAL');
    await createVerifyHandler({ prisma, logger })(fakeJob(s.data), undefined);
    expect(await prisma.factClaim.count({ where: { reportId: s.report.id } })).toBe(0);
  });

  it('rejects invalid payloads and unfinished reports', async () => {
    const handler = createVerifyHandler({ prisma, logger });
    await expect(handler(fakeJob({}), undefined)).rejects.toThrow(/Invalid/);
    const s = await seed();
    await prisma.researchReport.update({ where: { id: s.report.id }, data: { status: 'RUNNING' } });
    await expect(handler(fakeJob(s.data), undefined)).rejects.toThrow(/not ready/);
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'FAILED',
    );
  });
});
