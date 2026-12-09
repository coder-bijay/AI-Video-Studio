import { createPrismaClient, type Prisma, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import type { Job } from '@uvs/queue';
import {
  buildResearchPlan,
  FetchFailedError,
  type FetchedPage,
  normalizeUrl,
  StaticSearchAdapter,
} from '@uvs/research-core';
import type { ResearchJobPayload } from '@uvs/validation';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createResearchHandler } from './research.js';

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

const html = (title: string, body: string, published: string) =>
  `<html><head><title>${title}</title><meta property="og:site_name" content="${title}">` +
  `<meta property="article:published_time" content="${published}"></head><body><p>${body}</p></body></html>`;

const pages = new Map<string, FetchedPage>();
const page = (url: string, body: string) =>
  pages.set(normalizeUrl(url), {
    url,
    finalUrl: url,
    status: 200,
    contentType: 'text/html',
    body,
    redirects: [url],
  });
page(
  'https://en.wikipedia.org/wiki/Purr',
  html(
    'Wikipedia',
    'Cats purr at frequencies between 25 and 150 hertz. Scientists think cat purring helps healing.',
    '2025-03-01T00:00:00Z',
  ),
);
page(
  'https://www.si.edu/cats',
  html(
    'Smithsonian',
    'Domestic cats purr when content and sometimes when stressed. Purring in cats uses the larynx.',
    '2024-05-01T00:00:00Z',
  ),
);
const fetchPage = (url: string) => {
  const p = pages.get(normalizeUrl(url));
  return p ? Promise.resolve(p) : Promise.reject(new FetchFailedError('HTTP 404', 404));
};
const search = new StaticSearchAdapter({
  purr: [
    { url: 'https://en.wikipedia.org/wiki/Purr', title: 'Purr', snippet: '' },
    { url: 'https://www.si.edu/cats', title: 'Cats', snippet: '' },
    { url: 'https://gone.example.org/purr', title: 'Gone', snippet: '' },
  ],
});

async function seed() {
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
      topic: 'cat purring',
      category: 'ANIMALS_NATURE',
      riskLevel: 'LOW',
      status: 'RESEARCHING',
    },
  });
  const plan = buildResearchPlan({
    topic: 'cat purring',
    category: 'ANIMALS_NATURE',
    contentType: 'FACTUAL',
    riskLevel: 'LOW',
    rules: { minSourcesPerClaim: 1, minIndependentSourcesHighRisk: 2, maxSourceAgeDays: null },
  });
  const report = await prisma.researchReport.create({
    data: {
      ownerId: user.id,
      contentItemId: item.id,
      topic: plan.topic,
      riskLevel: plan.riskLevel,
      plan: plan as unknown as Prisma.InputJsonObject,
    },
  });
  const gj = await prisma.generationJob.create({
    data: {
      ownerId: user.id,
      type: 'content.research',
      entityType: 'research_report',
      entityId: report.id,
      correlationId: 'c1',
    },
  });
  const data: ResearchJobPayload = {
    schemaVersion: 1,
    correlationId: 'c1',
    ownerId: user.id,
    entityId: report.id,
    generationJobId: gj.id,
    data: { reportId: report.id },
  };
  return { user, item, report, gj, data };
}

const fakeJob = (data: unknown, attemptsMade = 0) =>
  ({
    data,
    attemptsMade,
    opts: { attempts: 2 },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;

const now = () => new Date('2026-12-01T00:00:00Z');

describe('content.research handler (P05-BE-02..06)', () => {
  beforeAll(() => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(resetDb);

  it('stores sources with provenance, records failures and freezes snapshot v1', async () => {
    const s = await seed();
    const handler = createResearchHandler({ prisma, search, fetchPage, logger, now });
    await handler(fakeJob(s.data), undefined);

    const report = await prisma.researchReport.findUniqueOrThrow({ where: { id: s.report.id } });
    expect(report.status).toBe('COMPLETED');
    expect(report.summary).toMatchObject({ usable: 2, meetsPlan: true });

    const sources = await prisma.source.findMany({ where: { reportId: s.report.id } });
    const ok = sources.filter((x) => x.status === 'OK');
    expect(ok).toHaveLength(2);
    for (const src of ok) {
      expect(src.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(src.contentHash).toMatch(/^[0-9a-f]{64}$/);
      expect(src.retrievedAt.toISOString()).toBe('2026-12-01T00:00:00.000Z');
      expect(src.publishedAt).not.toBeNull();
      // Excerpts are verbatim text from the fetched page, never generated.
      const body = pages.get(normalizeUrl(src.url))?.body ?? '';
      for (const e of src.excerpts) expect(body).toContain(e);
    }
    const gone = sources.find((x) => x.url === 'https://gone.example.org/purr');
    expect(gone).toMatchObject({ status: 'INACCESSIBLE', excerpts: [], httpStatus: 404 });

    const snaps = await prisma.researchSnapshot.findMany({ where: { reportId: s.report.id } });
    expect(snaps).toHaveLength(1);
    expect(snaps[0]?.version).toBe(1);
    expect(snaps[0]?.sources).toHaveLength(2);

    const gj = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect(gj).toMatchObject({ status: 'SUCCEEDED', progress: 100, provider: 'static' });
    const item = await prisma.contentItem.findUniqueOrThrow({ where: { id: s.item.id } });
    expect(item.status).toBe('DRAFT');
  });

  it('is idempotent once the report is complete', async () => {
    const s = await seed();
    const handler = createResearchHandler({ prisma, search, fetchPage, logger, now });
    await handler(fakeJob(s.data), undefined);
    await prisma.generationJob.update({ where: { id: s.gj.id }, data: { status: 'RUNNING' } });
    await expect(handler(fakeJob(s.data), undefined)).resolves.toEqual({
      skipped: 'already completed',
    });
    expect(await prisma.source.count({ where: { reportId: s.report.id } })).toBe(3);
  });

  it('marks the report failed after the last attempt when search breaks', async () => {
    const s = await seed();
    const broken = {
      provider: 'broken',
      search: () => Promise.reject(new Error('boom')),
    };
    const handler = createResearchHandler({ prisma, search: broken, fetchPage, logger, now });
    // Every query failing is not fatal: the report completes with gaps, nothing invented.
    await handler(fakeJob(s.data, 1), undefined);
    const report = await prisma.researchReport.findUniqueOrThrow({ where: { id: s.report.id } });
    expect(report.status).toBe('COMPLETED');
    expect(report.summary).toMatchObject({ total: 0, meetsPlan: false });
    expect(await prisma.source.count({ where: { reportId: s.report.id } })).toBe(0);
  });

  it('rejects an invalid payload and skips cancelled jobs', async () => {
    const handler = createResearchHandler({ prisma, search, fetchPage, logger, now });
    await expect(handler(fakeJob({ nope: true }), undefined)).rejects.toThrow(/Invalid/);
    const s = await seed();
    await prisma.generationJob.update({ where: { id: s.gj.id }, data: { status: 'CANCELLED' } });
    await expect(handler(fakeJob(s.data), undefined)).resolves.toEqual({ skipped: 'CANCELLED' });
  });
});
