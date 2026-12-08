import type { Prisma, PrismaClient } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { InvalidPayloadError, type JobHandler, UnrecoverableError } from '@uvs/queue';
import {
  buildResearchSnapshot,
  type FetchedPage,
  type ResearchPlan,
  runResearch,
  type SearchAdapter,
} from '@uvs/research-core';
import { researchJobPayloadSchema } from '@uvs/validation';

export interface ResearchDeps {
  prisma: PrismaClient;
  search: SearchAdapter;
  fetchPage: (url: string) => Promise<FetchedPage>;
  logger: Logger;
  now?: () => Date;
}

const date = (v: string | null) => (v ? new Date(v) : null);

/**
 * content.research: run the frozen plan, store every source with provenance (including the ones
 * that failed) and freeze snapshot v1. Idempotent: a completed report is not researched again.
 */
export function createResearchHandler({
  prisma,
  search,
  fetchPage,
  logger,
  now,
}: ResearchDeps): JobHandler {
  return async (job) => {
    const parsed = researchJobPayloadSchema.safeParse(job.data);
    if (!parsed.success || !parsed.data.generationJobId)
      throw new InvalidPayloadError('Invalid content.research payload');
    const { ownerId, generationJobId, data } = parsed.data;

    const gj = await prisma.generationJob.findFirst({ where: { id: generationJobId, ownerId } });
    if (!gj || gj.status === 'CANCELLED' || gj.status === 'SUCCEEDED')
      return { skipped: gj?.status ?? 'missing' };

    const report = await prisma.researchReport.findFirst({
      where: { id: data.reportId, ownerId },
      include: { contentItem: { select: { languages: true } } },
    });
    const finishItem = (contentItemId: string) =>
      prisma.contentItem.updateMany({
        where: { id: contentItemId, ownerId, status: 'RESEARCHING' },
        data: { status: 'DRAFT' },
      });
    if (!report) {
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: { status: 'FAILED', error: 'The report no longer exists', finishedAt: new Date() },
      });
      throw new UnrecoverableError('report not found');
    }
    if (report.status === 'COMPLETED') {
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: { status: 'SUCCEEDED', progress: 100, finishedAt: new Date(), error: null },
      });
      return { skipped: 'already completed' };
    }

    await prisma.$transaction([
      prisma.generationJob.update({
        where: { id: gj.id },
        data: {
          status: 'RUNNING',
          progress: 5,
          attempts: { increment: 1 },
          startedAt: gj.startedAt ?? new Date(),
          provider: search.provider,
        },
      }),
      prisma.researchReport.update({ where: { id: report.id }, data: { status: 'RUNNING' } }),
    ]);

    const plan = report.plan as unknown as ResearchPlan;
    let lastPct = 5;
    let outcome: Awaited<ReturnType<typeof runResearch>>;
    try {
      outcome = await runResearch(plan, {
        search,
        fetchPage,
        ...(now ? { now } : {}),
        ...(report.contentItem.languages[0] ? { language: report.contentItem.languages[0] } : {}),
        onProgress: async (pct) => {
          const p = Math.min(90, Math.max(5, Math.round(pct * 0.9)));
          if (p - lastPct < 5) return;
          lastPct = p;
          await prisma.generationJob.updateMany({
            where: { id: gj.id, status: 'RUNNING' },
            data: { progress: p },
          });
          await job.updateProgress(p);
        },
      });
    } catch (err) {
      const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      const message = 'Research failed';
      logger.warn({ reason: (err as Error).message, generationJobId, final }, 'research failed');
      if (final) {
        const at = new Date();
        await prisma.$transaction([
          prisma.generationJob.update({
            where: { id: gj.id },
            data: { status: 'FAILED', error: message, finishedAt: at },
          }),
          prisma.researchReport.update({
            where: { id: report.id },
            data: { status: 'FAILED', error: message, completedAt: at },
          }),
        ]);
        await finishItem(report.contentItemId);
      } else {
        await prisma.generationJob.update({
          where: { id: gj.id },
          data: { error: `${message}; retrying` },
        });
      }
      throw err;
    }

    const current = await prisma.generationJob.findUnique({
      where: { id: gj.id },
      select: { status: true },
    });
    if (current?.status === 'CANCELLED') {
      await prisma.researchReport.update({
        where: { id: report.id },
        data: { status: 'FAILED', error: 'Cancelled', completedAt: new Date() },
      });
      await finishItem(report.contentItemId);
      return { skipped: 'cancelled' };
    }

    await prisma.$transaction(async (tx) => {
      // A retried attempt may have stored part of the sources; start clean for this report.
      await tx.source.deleteMany({ where: { reportId: report.id, ownerId } });
      if (outcome.sources.length) {
        await tx.source.createMany({
          data: outcome.sources.map((s) => ({
            ownerId,
            reportId: report.id,
            url: s.url,
            finalUrl: s.finalUrl,
            normalizedUrl: s.normalizedUrl,
            fingerprint: s.fingerprint,
            site: s.site,
            title: s.title || null,
            publisher: s.publisher,
            author: s.author,
            publishedAt: date(s.publishedAt),
            modifiedAt: date(s.modifiedAt),
            retrievedAt: new Date(s.retrievedAt),
            contentHash: s.contentHash,
            httpStatus: s.httpStatus,
            status: s.status,
            statusReason: s.statusReason,
            excerpts: s.excerpts,
            query: s.query,
            provider: s.provider,
            preferred: s.preferred,
            duplicates: s.duplicates,
          })),
          skipDuplicates: true,
        });
      }
      const stored = await tx.source.findMany({ where: { reportId: report.id, ownerId } });
      const frozen = buildResearchSnapshot(
        plan,
        stored.map((s) => ({
          id: s.id,
          url: s.url,
          finalUrl: s.finalUrl,
          site: s.site,
          title: s.title,
          publisher: s.publisher,
          author: s.author,
          publishedAt: s.publishedAt?.toISOString() ?? null,
          modifiedAt: s.modifiedAt?.toISOString() ?? null,
          retrievedAt: s.retrievedAt.toISOString(),
          fingerprint: s.fingerprint,
          contentHash: s.contentHash,
          status: s.status,
          excerpts: s.excerpts,
          preferred: s.preferred,
          excluded: s.excluded,
          flagged: s.flagged,
          flagReason: s.flagReason,
        })),
      );
      await tx.researchSnapshot.deleteMany({ where: { reportId: report.id } });
      await tx.researchSnapshot.create({
        data: {
          ownerId,
          reportId: report.id,
          version: 1,
          sources: frozen.sources,
          summary: frozen.summary as unknown as Prisma.InputJsonObject,
          hash: frozen.hash,
        },
      });
      const summary = {
        total: outcome.sources.length,
        usable: outcome.usable,
        independentSites: outcome.independentSites,
        meetsPlan: outcome.meetsPlan,
        gaps: outcome.gaps,
        byStatus: outcome.sources.reduce<Record<string, number>>((acc, s) => {
          acc[s.status] = (acc[s.status] ?? 0) + 1;
          return acc;
        }, {}),
      };
      const at = new Date();
      await tx.researchReport.update({
        where: { id: report.id },
        data: { status: 'COMPLETED', summary, error: null, completedAt: at },
      });
      await tx.generationJob.update({
        where: { id: gj.id },
        data: { status: 'SUCCEEDED', progress: 100, error: null, finishedAt: at },
      });
      await tx.contentItem.updateMany({
        where: { id: report.contentItemId, ownerId, status: 'RESEARCHING' },
        data: { status: 'DRAFT' },
      });
    });
    await job.updateProgress(100);
    return {
      sources: outcome.sources.length,
      usable: outcome.usable,
      meetsPlan: outcome.meetsPlan,
    };
  };
}
