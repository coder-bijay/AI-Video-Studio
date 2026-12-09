import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { contentIntentSchema } from '@uvs/ai-core';
import type {
  GenerationJob,
  Prisma,
  PrismaClient,
  ResearchReport,
  ResearchSnapshot,
  Source,
  SourceAuditEvent,
} from '@uvs/database';
import {
  buildResearchPlan,
  buildResearchSnapshot,
  type ResearchPlan,
  type SnapshotSourceInput,
} from '@uvs/research-core';
import {
  CONTENT_JOBS,
  type ResearchJobPayload,
  type SourceActionInput,
  type StartResearch,
  videoBriefSchema,
} from '@uvs/validation';
import { conflict } from '../common/errors.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { ContentItemsService } from '../content-items/content-items.service.js';
import { ProjectRulesService } from '../context/project-rules.service.js';
import { QueueService } from '../infra/queue.service.js';
import { PRISMA } from '../infra/tokens.js';
import { toJobView } from '../jobs/jobs.service.js';
import { ProjectsService } from '../projects/projects.service.js';

const ACTIVE = ['QUEUED', 'RUNNING'] as const;
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const toSourceView = (s: Source) => ({
  id: s.id,
  reportId: s.reportId,
  url: s.url,
  finalUrl: s.finalUrl,
  site: s.site,
  title: s.title,
  publisher: s.publisher,
  author: s.author,
  publishedAt: iso(s.publishedAt),
  modifiedAt: iso(s.modifiedAt),
  retrievedAt: s.retrievedAt.toISOString(),
  fingerprint: s.fingerprint,
  contentHash: s.contentHash,
  httpStatus: s.httpStatus,
  status: s.status,
  statusReason: s.statusReason,
  excerpts: s.excerpts,
  query: s.query,
  provider: s.provider,
  preferred: s.preferred,
  duplicates: s.duplicates,
  excluded: s.excluded,
  exclusionReason: s.exclusionReason,
  flagged: s.flagged,
  flagReason: s.flagReason,
});

export const toAuditView = (e: SourceAuditEvent) => ({
  id: e.id,
  sourceId: e.sourceId,
  action: e.action,
  reason: e.reason,
  createdAt: e.createdAt.toISOString(),
});

export const toSnapshotView = (s: ResearchSnapshot, withSources = false) => ({
  id: s.id,
  reportId: s.reportId,
  version: s.version,
  hash: s.hash,
  summary: s.summary,
  createdAt: s.createdAt.toISOString(),
  ...(withSources ? { sources: s.sources } : {}),
});

export const toReportView = (r: ResearchReport, job?: GenerationJob | null) => ({
  id: r.id,
  contentItemId: r.contentItemId,
  contextSnapshotId: r.contextSnapshotId,
  status: r.status,
  topic: r.topic,
  riskLevel: r.riskLevel,
  plan: r.plan as unknown as ResearchPlan,
  summary: r.summary,
  error: r.error,
  job: job ? toJobView(job) : null,
  createdAt: r.createdAt.toISOString(),
  completedAt: iso(r.completedAt),
});

export const snapshotInput = (s: Source): SnapshotSourceInput => ({
  id: s.id,
  url: s.url,
  finalUrl: s.finalUrl,
  site: s.site,
  title: s.title,
  publisher: s.publisher,
  author: s.author,
  publishedAt: iso(s.publishedAt),
  modifiedAt: iso(s.modifiedAt),
  retrievedAt: s.retrievedAt.toISOString(),
  fingerprint: s.fingerprint,
  contentHash: s.contentHash,
  status: s.status,
  excerpts: s.excerpts,
  preferred: s.preferred,
  excluded: s.excluded,
  flagged: s.flagged,
  flagReason: s.flagReason,
});

@Injectable()
export class ResearchService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly items: ContentItemsService,
    private readonly projects: ProjectsService,
    private readonly rules: ProjectRulesService,
    private readonly queues: QueueService,
  ) {}

  /** Latest validated intent from a conversation linked to the item, for entities and signals. */
  private async latestIntent(ownerId: string, contentItemId: string) {
    const m = await this.prisma.message.findFirst({
      where: {
        ownerId,
        role: 'ASSISTANT',
        intent: { not: null as unknown as Prisma.InputJsonValue },
        conversation: { contentItemId },
      },
      orderBy: { createdAt: 'desc' },
    });
    const parsed = contentIntentSchema.safeParse(m?.intent);
    return parsed.success ? parsed.data : null;
  }

  /** Builds the plan from the frozen rules context and queues retrieval (202). */
  async start(ownerId: string, contentItemId: string, input: StartResearch, requestId?: string) {
    const item = await this.items.get(ownerId, contentItemId);
    await this.projects.getActive(ownerId, item.projectId);
    if (item.status === 'ARCHIVED')
      throw conflict('ITEM_ARCHIVED', 'This content item is archived');
    const busy = await this.prisma.researchReport.count({
      where: { ownerId, contentItemId: item.id, status: { in: [...ACTIVE] } },
    });
    if (busy) throw conflict('RESEARCH_IN_PROGRESS', 'Research is already running for this item');

    const snapshot = await this.rules.snapshot(ownerId, item.projectId, {
      purpose: 'research',
      contentItemId: item.id,
    });
    const ctx = await this.rules.resolve(ownerId, item.projectId);
    const intent = await this.latestIntent(ownerId, item.id);
    const topic = item.topic || intent?.topic || item.title;
    const plan = buildResearchPlan({
      topic,
      title: item.title,
      category: item.category,
      contentType: item.contentType ?? intent?.contentType ?? null,
      riskLevel: item.riskLevel ?? intent?.riskLevel ?? null,
      riskSignals: intent?.riskSignals,
      entities: intent?.entities.map((e) => e.name),
      rules: ctx.rules.verification,
    });
    for (const q of input.extraQueries) if (!plan.queries.includes(q)) plan.queries.push(q);
    // The user's own pages: those they gave now, plus a product video's official link.
    const brief = videoBriefSchema.safeParse(item.brief);
    const productUrl = item.mode === 'PRODUCT' && brief.success ? brief.data.product?.ctaUrl : null;
    plan.sourceUrls = [
      ...new Set([...input.sourceUrls, ...(productUrl ? [productUrl] : [])]),
    ].slice(0, 6);

    const correlationId = requestId ?? randomUUID();
    const { report, job } = await this.prisma.$transaction(async (tx) => {
      const report = await tx.researchReport.create({
        data: {
          ownerId,
          contentItemId: item.id,
          contextSnapshotId: snapshot.id,
          topic,
          riskLevel: plan.riskLevel,
          plan: plan as unknown as Prisma.InputJsonObject,
        },
      });
      const job = await tx.generationJob.create({
        data: {
          ownerId,
          type: CONTENT_JOBS.research,
          entityType: 'research_report',
          entityId: report.id,
          correlationId,
        },
      });
      await tx.researchReport.update({
        where: { id: report.id },
        data: { generationJobId: job.id },
      });
      await tx.contentItem.update({ where: { id: item.id }, data: { status: 'RESEARCHING' } });
      return { report: { ...report, generationJobId: job.id }, job };
    });

    const payload: ResearchJobPayload = {
      schemaVersion: 1,
      correlationId,
      ownerId,
      entityId: report.id,
      generationJobId: job.id,
      data: { reportId: report.id },
    };
    try {
      await this.queues.enqueue('content', CONTENT_JOBS.research, payload);
    } catch (err) {
      const now = new Date();
      await this.prisma.$transaction([
        this.prisma.generationJob.update({
          where: { id: job.id },
          data: { status: 'FAILED', error: 'Could not queue the research', finishedAt: now },
        }),
        this.prisma.researchReport.update({
          where: { id: report.id },
          data: { status: 'FAILED', error: 'Could not queue the research', completedAt: now },
        }),
        this.prisma.contentItem.update({ where: { id: item.id }, data: { status: 'DRAFT' } }),
      ]);
      throw err;
    }
    return { report: toReportView(report, job), job: toJobView(job) };
  }

  async list(ownerId: string, contentItemId: string) {
    const item = await this.items.get(ownerId, contentItemId);
    const reports = await this.prisma.researchReport.findMany({
      where: { ownerId, contentItemId: item.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    const jobs = await this.jobsFor(ownerId, reports);
    return reports.map((r) => toReportView(r, jobs.get(r.id)));
  }

  private async jobsFor(ownerId: string, reports: ResearchReport[]) {
    const ids = reports.map((r) => r.generationJobId).filter((x): x is string => !!x);
    const jobs = ids.length
      ? await this.prisma.generationJob.findMany({ where: { ownerId, id: { in: ids } } })
      : [];
    return new Map(jobs.map((j) => [j.entityId, j]));
  }

  private async getOwned(ownerId: string, id: string) {
    return assertFound(
      await this.prisma.researchReport.findFirst({ where: ownedById(id, ownerId) }),
      'Research report',
    );
  }

  async get(ownerId: string, id: string) {
    const r = await this.getOwned(ownerId, id);
    const [sources, snapshots, jobs] = await Promise.all([
      this.prisma.source.findMany({
        where: { ownerId, reportId: r.id },
        orderBy: [{ preferred: 'desc' }, { createdAt: 'asc' }],
      }),
      this.prisma.researchSnapshot.findMany({
        where: { ownerId, reportId: r.id },
        orderBy: { version: 'desc' },
      }),
      this.jobsFor(ownerId, [r]),
    ]);
    return {
      ...toReportView(r, jobs.get(r.id)),
      sources: sources.map(toSourceView),
      snapshots: snapshots.map((s) => toSnapshotView(s)),
    };
  }

  private async getSource(ownerId: string, id: string) {
    return assertFound(
      await this.prisma.source.findFirst({
        where: ownedById(id, ownerId),
        include: { report: true },
      }),
      'Source',
    );
  }

  /** Exclude/include/flag/unflag with a reason; every decision is appended to the audit trail. */
  async act(ownerId: string, sourceId: string, input: SourceActionInput) {
    const s = await this.getSource(ownerId, sourceId);
    if (s.report.status !== 'COMPLETED')
      throw conflict('RESEARCH_NOT_COMPLETE', 'Wait for the research to finish');
    const change: Prisma.SourceUpdateInput =
      input.action === 'exclude'
        ? { excluded: true, exclusionReason: input.reason }
        : input.action === 'include'
          ? { excluded: false, exclusionReason: null }
          : input.action === 'flag'
            ? { flagged: true, flagReason: input.reason }
            : { flagged: false, flagReason: null };
    const already =
      (input.action === 'exclude' && s.excluded) ||
      (input.action === 'include' && !s.excluded) ||
      (input.action === 'flag' && s.flagged) ||
      (input.action === 'unflag' && !s.flagged);
    if (already) throw conflict('NO_CHANGE', `The source is already ${input.action}d`);
    const [updated] = await this.prisma.$transaction([
      this.prisma.source.update({ where: { id: s.id }, data: change }),
      this.prisma.sourceAuditEvent.create({
        data: {
          ownerId,
          sourceId: s.id,
          action: input.action.toUpperCase() as SourceAuditEvent['action'],
          reason: input.reason,
        },
      }),
    ]);
    return toSourceView(updated);
  }

  async audit(ownerId: string, sourceId: string) {
    const s = await this.getSource(ownerId, sourceId);
    const events = await this.prisma.sourceAuditEvent.findMany({
      where: { ownerId, sourceId: s.id },
      orderBy: { createdAt: 'desc' },
    });
    return events.map(toAuditView);
  }

  /** Freeze the current curation as a new immutable snapshot version. */
  async createSnapshot(ownerId: string, reportId: string) {
    const r = await this.getOwned(ownerId, reportId);
    if (r.status !== 'COMPLETED')
      throw conflict('RESEARCH_NOT_COMPLETE', 'Wait for the research to finish');
    const sources = await this.prisma.source.findMany({ where: { ownerId, reportId: r.id } });
    const frozen = buildResearchSnapshot(
      r.plan as unknown as ResearchPlan,
      sources.map(snapshotInput),
    );
    const latest = await this.prisma.researchSnapshot.findFirst({
      where: { reportId: r.id },
      orderBy: { version: 'desc' },
    });
    if (latest?.hash === frozen.hash) return toSnapshotView(latest);
    try {
      const s = await this.prisma.researchSnapshot.create({
        data: {
          ownerId,
          reportId: r.id,
          version: (latest?.version ?? 0) + 1,
          sources: frozen.sources,
          summary: frozen.summary as unknown as Prisma.InputJsonObject,
          hash: frozen.hash,
        },
      });
      return toSnapshotView(s);
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002')
        throw conflict('SNAPSHOT_CONFLICT', 'Another snapshot was just created; try again');
      throw e;
    }
  }

  async getSnapshot(ownerId: string, id: string) {
    return toSnapshotView(
      assertFound(
        await this.prisma.researchSnapshot.findFirst({ where: ownedById(id, ownerId) }),
        'Research snapshot',
      ),
      true,
    );
  }
}
