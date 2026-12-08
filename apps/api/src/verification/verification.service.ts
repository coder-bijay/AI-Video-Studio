import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  ClaimEvidence,
  FactClaim,
  Prisma,
  PrismaClient,
  ResearchReport,
  Source,
  VerificationReview,
  VerificationSnapshot,
} from '@uvs/database';
import {
  type AddClaim,
  type ReviewClaim,
  type UpdateClaim,
  VERIFICATION_JOBS,
  type VerificationJobPayload,
} from '@uvs/validation';
import {
  claimsHash,
  evaluateClaim,
  evaluateGate,
  type EvidenceMatch,
  isTimeSensitive,
  normalizeClaim,
  policyFromContext,
  sourcesFromSnapshot,
  VERIFICATION_POLICY_VERSION,
} from '@uvs/verification-core';
import { AppError, conflict } from '../common/errors.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { QueueService } from '../infra/queue.service.js';
import { PRISMA } from '../infra/tokens.js';
import { toJobView } from '../jobs/jobs.service.js';

const ACTIVE = ['QUEUED', 'RUNNING'] as const;
export const VERIFICATION_ENTITY = 'verification';
const APPROVABLE = new Set<FactClaim['status']>([
  'NEEDS_HUMAN_REVIEW',
  'PARTIALLY_VERIFIED',
  'OUTDATED',
]);

const evidenceRows = (ownerId: string, claimId: string, matches: EvidenceMatch[]) =>
  matches.map((m) => ({
    ownerId,
    claimId,
    sourceId: m.sourceId,
    stance: m.stance,
    excerpt: m.excerpt,
    score: m.score,
    stale: m.stale,
    flagged: m.flagged,
  }));

const unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);

type ClaimWithEvidence = FactClaim & {
  evidence: (ClaimEvidence & {
    source: Pick<Source, 'url' | 'title' | 'site' | 'publisher' | 'publishedAt'>;
  })[];
};

export const toClaimView = (c: ClaimWithEvidence) => ({
  id: c.id,
  reportId: c.reportId,
  researchSnapshotId: c.researchSnapshotId,
  text: c.text,
  type: c.type,
  origin: c.origin,
  status: c.status,
  autoStatus: c.autoStatus,
  humanDecided: c.status !== c.autoStatus,
  reasons: c.reasons,
  riskLevel: c.riskLevel,
  timeSensitive: c.timeSensitive,
  mandatory: c.mandatory,
  removed: c.removed,
  revision: c.revision,
  evidence: c.evidence.map((e) => ({
    id: e.id,
    sourceId: e.sourceId,
    stance: e.stance,
    excerpt: e.excerpt,
    score: e.score,
    stale: e.stale,
    flagged: e.flagged,
    source: {
      url: e.source.url,
      title: e.source.title,
      site: e.source.site,
      publisher: e.source.publisher,
      publishedAt: e.source.publishedAt?.toISOString() ?? null,
    },
  })),
  updatedAt: c.updatedAt.toISOString(),
});

export const toReviewView = (r: VerificationReview) => ({
  id: r.id,
  claimRevision: r.claimRevision,
  reviewerType: r.reviewerType,
  reviewerId: r.reviewerId,
  decision: r.decision,
  fromStatus: r.fromStatus,
  toStatus: r.toStatus,
  rationale: r.rationale,
  policyVersion: r.policyVersion,
  sourceIds: r.sourceIds,
  createdAt: r.createdAt.toISOString(),
});

export const toVerificationSnapshotView = (s: VerificationSnapshot, withClaims = false) => ({
  id: s.id,
  reportId: s.reportId,
  contentItemId: s.contentItemId,
  researchSnapshotId: s.researchSnapshotId,
  version: s.version,
  claimsHash: s.claimsHash,
  policyVersion: s.policyVersion,
  passed: s.passed,
  issues: s.issues,
  createdAt: s.createdAt.toISOString(),
  ...(withClaims ? { claims: s.claims } : {}),
});

const EVIDENCE_INCLUDE = {
  evidence: {
    orderBy: { score: 'desc' },
    include: {
      source: {
        select: { url: true, title: true, site: true, publisher: true, publishedAt: true },
      },
    },
  },
} as const satisfies Prisma.FactClaimInclude;

@Injectable()
export class VerificationService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly queues: QueueService,
  ) {}

  private async getReport(ownerId: string, id: string) {
    return assertFound(
      await this.prisma.researchReport.findFirst({
        where: ownedById(id, ownerId),
        include: { contentItem: true, contextSnapshot: true },
      }),
      'Research report',
    );
  }

  private latestResearchSnapshot(reportId: string) {
    return this.prisma.researchSnapshot.findFirst({
      where: { reportId },
      orderBy: { version: 'desc' },
    });
  }

  private async requireReady(report: ResearchReport) {
    if (report.status !== 'COMPLETED')
      throw conflict('RESEARCH_NOT_COMPLETE', 'Wait for the research to finish');
    const snap = await this.latestResearchSnapshot(report.id);
    if (!snap) throw conflict('NO_RESEARCH_SNAPSHOT', 'Save a research snapshot first');
    return snap;
  }

  private latestJob(ownerId: string, reportId: string) {
    return this.prisma.generationJob.findFirst({
      where: { ownerId, entityType: VERIFICATION_ENTITY, entityId: reportId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Queue extraction and evaluation against the latest research snapshot (202). */
  async start(ownerId: string, reportId: string, requestId?: string) {
    const report = await this.getReport(ownerId, reportId);
    const snap = await this.requireReady(report);
    const busy = await this.prisma.generationJob.count({
      where: {
        ownerId,
        entityType: VERIFICATION_ENTITY,
        entityId: report.id,
        status: { in: [...ACTIVE] },
      },
    });
    if (busy) throw conflict('VERIFICATION_IN_PROGRESS', 'Verification is already running');
    const correlationId = requestId ?? randomUUID();
    const job = await this.prisma.$transaction(async (tx) => {
      const j = await tx.generationJob.create({
        data: {
          ownerId,
          type: VERIFICATION_JOBS.run,
          entityType: VERIFICATION_ENTITY,
          entityId: report.id,
          correlationId,
        },
      });
      await tx.contentItem.updateMany({
        where: { id: report.contentItemId, ownerId, status: { not: 'ARCHIVED' } },
        data: { status: 'VERIFYING' },
      });
      return j;
    });
    const payload: VerificationJobPayload = {
      schemaVersion: 1,
      correlationId,
      ownerId,
      entityId: report.id,
      generationJobId: job.id,
      data: { reportId: report.id, researchSnapshotId: snap.id },
    };
    try {
      await this.queues.enqueue('verification', VERIFICATION_JOBS.run, payload);
    } catch (err) {
      await this.prisma.$transaction([
        this.prisma.generationJob.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            error: 'Could not queue the verification',
            finishedAt: new Date(),
          },
        }),
        this.prisma.contentItem.updateMany({
          where: { id: report.contentItemId, ownerId, status: 'VERIFYING' },
          data: { status: 'DRAFT' },
        }),
      ]);
      throw err;
    }
    return { job: toJobView(job), researchSnapshotId: snap.id };
  }

  async listClaims(ownerId: string, reportId: string) {
    const report = await this.getReport(ownerId, reportId);
    const [claims, job, latest] = await Promise.all([
      this.prisma.factClaim.findMany({
        where: { ownerId, reportId: report.id },
        include: EVIDENCE_INCLUDE,
        orderBy: { createdAt: 'asc' },
      }),
      this.latestJob(ownerId, report.id),
      this.prisma.verificationSnapshot.findFirst({
        where: { reportId: report.id },
        orderBy: { version: 'desc' },
      }),
    ]);
    return {
      reportId: report.id,
      contentType: report.contentItem.contentType,
      claims: claims.map(toClaimView),
      job: job ? toJobView(job) : null,
      latestSnapshot: latest ? toVerificationSnapshotView(latest) : null,
    };
  }

  private async getClaim(ownerId: string, id: string) {
    return assertFound(
      await this.prisma.factClaim.findFirst({
        where: ownedById(id, ownerId),
        include: {
          ...EVIDENCE_INCLUDE,
          report: { include: { contentItem: true, contextSnapshot: true } },
        },
      }),
      'Claim',
    );
  }

  private assertTypeAllowed(type: AddClaim['type'], contentType: string | null) {
    // Only content with invented parts may mark a claim as creative; factual content never can.
    if (type === 'CREATIVE' && contentType !== 'MIXED' && contentType !== 'FICTIONAL')
      throw unprocessable(
        'CREATIVE_NOT_ALLOWED',
        'Only mixed or fictional content can contain creative elements',
      );
  }

  /** Evaluate synchronously against the latest research snapshot (deterministic, no provider call). */
  private async evaluate(
    report: ResearchReport & { contextSnapshot: { context: Prisma.JsonValue } | null },
    claim: { text: string; type: AddClaim['type']; riskLevel: FactClaim['riskLevel'] },
  ) {
    const snap = await this.requireReady(report);
    const r = evaluateClaim(
      claim,
      sourcesFromSnapshot(snap.sources),
      policyFromContext(report.contextSnapshot?.context),
    );
    return { ...r, snap };
  }

  async addClaim(ownerId: string, reportId: string, input: AddClaim) {
    const report = await this.getReport(ownerId, reportId);
    this.assertTypeAllowed(input.type, report.contentItem.contentType);
    const r = await this.evaluate(report, { ...input, riskLevel: report.riskLevel });
    const sourceIds = r.matches.map((m) => m.sourceId);
    const id = await this.prisma.$transaction(async (tx) => {
      const c = await tx.factClaim.create({
        data: {
          ownerId,
          reportId: report.id,
          researchSnapshotId: r.snap.id,
          text: input.text,
          normalized: normalizeClaim(input.text),
          type: input.type,
          origin: 'MANUAL',
          status: r.status,
          autoStatus: r.status,
          reasons: r.reasons,
          riskLevel: report.riskLevel,
          timeSensitive: isTimeSensitive(input.text),
        },
      });
      if (r.matches.length)
        await tx.claimEvidence.createMany({
          data: evidenceRows(ownerId, c.id, r.matches),
        });
      await tx.verificationReview.create({
        data: {
          ownerId,
          claimId: c.id,
          claimRevision: 1,
          reviewerType: 'SYSTEM',
          decision: 'EVALUATED',
          toStatus: r.status,
          rationale: r.reasons.join('; '),
          policyVersion: VERIFICATION_POLICY_VERSION,
          sourceIds,
        },
      });
      return c.id;
    });
    return toClaimView(await this.getClaim(ownerId, id));
  }

  /**
   * Editing the text or type re-verifies the claim (P06-BE-07): a meaning change discards any
   * human decision, bumps the revision and so makes every earlier verification snapshot stale.
   */
  async updateClaim(ownerId: string, id: string, input: UpdateClaim, userId: string) {
    const c = await this.getClaim(ownerId, id);
    const type = input.type ?? c.type;
    const text = input.text ?? c.text;
    this.assertTypeAllowed(type, c.report.contentItem.contentType);
    const normalized = normalizeClaim(text);
    if (normalized === c.normalized && type === c.type) {
      if (text !== c.text)
        await this.prisma.factClaim.update({ where: { id: c.id }, data: { text } });
      return toClaimView(await this.getClaim(ownerId, id));
    }
    const r = await this.evaluate(c.report, { text, type, riskLevel: c.riskLevel });
    await this.prisma.$transaction(async (tx) => {
      await tx.claimEvidence.deleteMany({ where: { claimId: c.id } });
      if (r.matches.length)
        await tx.claimEvidence.createMany({
          data: evidenceRows(ownerId, c.id, r.matches),
        });
      const updated = await tx.factClaim.update({
        where: { id: c.id },
        data: {
          text,
          normalized,
          type,
          status: r.status,
          autoStatus: r.status,
          reasons: r.reasons,
          researchSnapshotId: r.snap.id,
          timeSensitive: isTimeSensitive(text),
          revision: { increment: 1 },
        },
      });
      await tx.verificationReview.create({
        data: {
          ownerId,
          claimId: c.id,
          claimRevision: updated.revision,
          reviewerType: 'HUMAN',
          reviewerId: userId,
          decision: 'EDITED',
          fromStatus: c.status,
          toStatus: r.status,
          rationale:
            type !== c.type
              ? `Marked ${type.toLowerCase()}; re-verified: ${r.reasons.join('; ')}`
              : `Text changed; re-verified: ${r.reasons.join('; ')}`,
          policyVersion: VERIFICATION_POLICY_VERSION,
          sourceIds: r.matches.map((m) => m.sourceId),
        },
      });
    });
    return toClaimView(await this.getClaim(ownerId, id));
  }

  /** Human decisions (P06-FE-03): each one needs a rationale and is appended to the history. */
  async review(ownerId: string, id: string, input: ReviewClaim, userId: string) {
    const c = await this.getClaim(ownerId, id);
    let data: Prisma.FactClaimUpdateInput;
    switch (input.decision) {
      case 'APPROVE':
        if (c.removed) throw conflict('CLAIM_REMOVED', 'Restore the claim before approving it');
        if (!APPROVABLE.has(c.status))
          throw unprocessable(
            'REVIEW_NOT_ALLOWED',
            c.status === 'VERIFIED'
              ? 'This claim is already verified'
              : 'Unverified or contradicted claims cannot be approved; correct, reword or remove them',
          );
        if (!c.evidence.some((e) => e.stance === 'SUPPORTS'))
          throw unprocessable('REVIEW_NOT_ALLOWED', 'There is no supporting evidence to approve');
        data = { status: 'VERIFIED' };
        break;
      case 'REJECT':
        if (c.status === 'UNVERIFIED')
          throw conflict('NO_CHANGE', 'The claim is already unverified');
        data = { status: 'UNVERIFIED' };
        break;
      case 'REMOVE':
        if (c.removed) throw conflict('NO_CHANGE', 'The claim is already removed');
        data = { removed: true };
        break;
      case 'RESTORE':
        if (!c.removed) throw conflict('NO_CHANGE', 'The claim is not removed');
        data = { removed: false };
        break;
    }
    const toStatus = (data.status as FactClaim['status'] | undefined) ?? c.status;
    await this.prisma.$transaction([
      // Status and removal are part of the claims hash, so any decision makes older snapshots stale.
      this.prisma.factClaim.update({ where: { id: c.id }, data }),
      this.prisma.verificationReview.create({
        data: {
          ownerId,
          claimId: c.id,
          claimRevision: c.revision,
          reviewerType: 'HUMAN',
          reviewerId: userId,
          decision: input.decision,
          fromStatus: c.status,
          toStatus,
          rationale: input.rationale,
          policyVersion: VERIFICATION_POLICY_VERSION,
          sourceIds: [...new Set(c.evidence.map((e) => e.sourceId))],
        },
      }),
    ]);
    return toClaimView(await this.getClaim(ownerId, id));
  }

  async reviews(ownerId: string, id: string) {
    const c = await this.getClaim(ownerId, id);
    const rows = await this.prisma.verificationReview.findMany({
      where: { ownerId, claimId: c.id },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toReviewView);
  }

  /** Freeze claims and the gate result as an immutable, versioned snapshot (P06-BE-05). */
  async finalize(ownerId: string, reportId: string) {
    const report = await this.getReport(ownerId, reportId);
    const snap = await this.requireReady(report);
    const claims = await this.prisma.factClaim.findMany({
      where: { ownerId, reportId: report.id },
      include: { evidence: { select: { sourceId: true, stance: true, excerpt: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (claims.some((c) => c.researchSnapshotId !== snap.id))
      throw conflict(
        'VERIFICATION_OUTDATED',
        'The research snapshot changed since verification. Run verification again.',
      );
    const gate = evaluateGate({ contentType: report.contentItem.contentType, claims });
    const hash = claimsHash(claims);
    const latest = await this.prisma.verificationSnapshot.findFirst({
      where: { reportId: report.id },
      orderBy: { version: 'desc' },
    });
    if (latest?.claimsHash === hash && latest.researchSnapshotId === snap.id)
      return toVerificationSnapshotView(latest);
    try {
      const s = await this.prisma.verificationSnapshot.create({
        data: {
          ownerId,
          reportId: report.id,
          contentItemId: report.contentItemId,
          researchSnapshotId: snap.id,
          version: (latest?.version ?? 0) + 1,
          claims: claims.map((c) => ({
            id: c.id,
            text: c.text,
            type: c.type,
            status: c.status,
            removed: c.removed,
            revision: c.revision,
            evidence: c.evidence,
          })),
          claimsHash: hash,
          policyVersion: VERIFICATION_POLICY_VERSION,
          passed: gate.allowed,
          issues: gate.issues as unknown as Prisma.InputJsonArray,
        },
      });
      return toVerificationSnapshotView(s);
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002')
        throw conflict('SNAPSHOT_CONFLICT', 'Another snapshot was just created; try again');
      throw e;
    }
  }

  async getSnapshot(ownerId: string, id: string) {
    return toVerificationSnapshotView(
      assertFound(
        await this.prisma.verificationSnapshot.findFirst({ where: ownedById(id, ownerId) }),
        'Verification snapshot',
      ),
      true,
    );
  }
}
