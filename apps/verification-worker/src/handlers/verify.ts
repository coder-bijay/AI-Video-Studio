import type { FactClaim, Prisma, PrismaClient } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { InvalidPayloadError, type JobHandler, UnrecoverableError } from '@uvs/queue';
import { verificationJobPayloadSchema } from '@uvs/validation';
import {
  evaluateClaim,
  type EvidenceMatch,
  claimsFromBrief,
  extractClaims,
  isTimeSensitive,
  jaccard,
  normalizeClaim,
  policyFromContext,
  sourcesFromSnapshot,
  VERIFICATION_POLICY_VERSION,
} from '@uvs/verification-core';

export interface VerifyDeps {
  prisma: PrismaClient;
  logger: Logger;
}

const MAX_EXTRACTED = 10;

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

/**
 * verification.run: extract claims from a research snapshot and evaluate every claim of the
 * report against it under the frozen policy. Human decisions survive only while the claim text
 * and the evidence snapshot are unchanged (P06-BE-07). Every status change is logged.
 */
export function createVerifyHandler({ prisma, logger }: VerifyDeps): JobHandler {
  return async (job) => {
    const parsed = verificationJobPayloadSchema.safeParse(job.data);
    if (!parsed.success || !parsed.data.generationJobId)
      throw new InvalidPayloadError('Invalid verification.run payload');
    const { ownerId, generationJobId, data } = parsed.data;

    const gj = await prisma.generationJob.findFirst({ where: { id: generationJobId, ownerId } });
    if (!gj || gj.status === 'CANCELLED' || gj.status === 'SUCCEEDED')
      return { skipped: gj?.status ?? 'missing' };

    const fail = async (error: string) => {
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: { status: 'FAILED', error, finishedAt: new Date() },
      });
      throw new UnrecoverableError(error);
    };
    const report = await prisma.researchReport.findFirst({
      where: { id: data.reportId, ownerId },
      include: {
        contextSnapshot: true,
        contentItem: { select: { contentType: true, brief: true } },
      },
    });
    if (!report || report.status !== 'COMPLETED') return fail('The research report is not ready');
    const snapshot = await prisma.researchSnapshot.findFirst({
      where: { id: data.researchSnapshotId, reportId: report.id, ownerId },
    });
    if (!snapshot) return fail('The research snapshot no longer exists');

    await prisma.generationJob.update({
      where: { id: gj.id },
      data: {
        status: 'RUNNING',
        progress: 10,
        attempts: { increment: 1 },
        startedAt: gj.startedAt ?? new Date(),
        provider: 'rules',
      },
    });

    const policy = policyFromContext(report.contextSnapshot?.context);
    const sources = sourcesFromSnapshot(snapshot.sources);
    const sourceIds = sources.map((s) => s.id);
    const existing = await prisma.factClaim.findMany({ where: { reportId: report.id, ownerId } });
    const fictional = report.contentItem.contentType === 'FICTIONAL';
    // The brief's own facts (price, highlights) first: they are what the video will say.
    const fromBrief = fictional
      ? []
      : claimsFromBrief(report.contentItem.brief).map((text) => ({
          text,
          timeSensitive: isTimeSensitive(text),
          sourceIds: [] as string[],
        }));
    const fresh = (
      fictional ? [] : [...fromBrief, ...extractClaims(report.topic, sources, MAX_EXTRACTED)]
    )
      .filter((c, i, all) => all.findIndex((o) => jaccard(o.text, c.text) >= 0.6) === i)
      .filter((c) => !existing.some((e) => jaccard(e.text, c.text) >= 0.6))
      .slice(0, MAX_EXTRACTED + fromBrief.length);

    const counts: Record<string, number> = {};
    await prisma.$transaction(
      async (tx) => {
        const review = (
          c: FactClaim,
          toStatus: FactClaim['status'],
          fromStatus: FactClaim['status'] | null,
          rationale: string,
        ): Prisma.VerificationReviewCreateManyInput => ({
          ownerId,
          claimId: c.id,
          claimRevision: c.revision,
          reviewerType: 'SYSTEM',
          decision: 'EVALUATED',
          fromStatus,
          toStatus,
          rationale,
          policyVersion: VERIFICATION_POLICY_VERSION,
          sourceIds,
        });
        const reviews: Prisma.VerificationReviewCreateManyInput[] = [];

        for (const c of existing) {
          const r = evaluateClaim(
            { text: c.text, type: c.type, riskLevel: c.riskLevel },
            sources,
            policy,
          );
          const evidenceChanged = c.researchSnapshotId !== snapshot.id;
          const humanDecided = c.status !== c.autoStatus;
          const status = humanDecided && !evidenceChanged ? c.status : r.status;
          await tx.claimEvidence.deleteMany({ where: { claimId: c.id } });
          if (r.matches.length)
            await tx.claimEvidence.createMany({ data: evidenceRows(ownerId, c.id, r.matches) });
          const updated = await tx.factClaim.update({
            where: { id: c.id },
            data: {
              status,
              autoStatus: r.status,
              reasons: r.reasons,
              researchSnapshotId: snapshot.id,
            },
          });
          if (status !== c.status || r.status !== c.autoStatus || evidenceChanged)
            reviews.push(
              review(
                updated,
                status,
                c.status,
                evidenceChanged && humanDecided
                  ? `Evidence changed; earlier decision reset. ${r.reasons.join('; ')}`
                  : r.reasons.join('; '),
              ),
            );
          counts[status] = (counts[status] ?? 0) + 1;
        }

        for (const x of fresh) {
          const r = evaluateClaim(
            { text: x.text, type: 'FACTUAL', riskLevel: report.riskLevel },
            sources,
            policy,
          );
          const c = await tx.factClaim.create({
            data: {
              ownerId,
              reportId: report.id,
              researchSnapshotId: snapshot.id,
              text: x.text,
              normalized: normalizeClaim(x.text),
              type: 'FACTUAL',
              origin: 'EXTRACTED',
              status: r.status,
              autoStatus: r.status,
              reasons: r.reasons,
              riskLevel: report.riskLevel,
              timeSensitive: x.timeSensitive || isTimeSensitive(x.text),
            },
          });
          if (r.matches.length)
            await tx.claimEvidence.createMany({ data: evidenceRows(ownerId, c.id, r.matches) });
          reviews.push(review(c, r.status, null, r.reasons.join('; ')));
          counts[r.status] = (counts[r.status] ?? 0) + 1;
        }
        if (reviews.length) await tx.verificationReview.createMany({ data: reviews });
        await tx.generationJob.update({
          where: { id: gj.id },
          data: { status: 'SUCCEEDED', progress: 100, error: null, finishedAt: new Date() },
        });
        await tx.contentItem.updateMany({
          where: { id: report.contentItemId, ownerId, status: 'VERIFYING' },
          data: { status: 'DRAFT' },
        });
      },
      { timeout: 30_000 },
    );
    await job.updateProgress(100);
    logger.info({ generationJobId, added: fresh.length, counts }, 'verification complete');
    return { added: fresh.length, counts };
  };
}
