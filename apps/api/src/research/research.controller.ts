import { continueAuto } from '../content/auto-follow';
import { Body, ConflictException, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { ClaimStatus } from '@avs/shared-types';
import { fingerprint } from '@avs/research-core';
import { AddEvidenceSchema as AddEvidence, ExcludeSourceSchema, PatchClaimSchema as PatchClaim, ReviewSchema as Review } from '@avs/validation';
import { audit } from '../common/audit';
import { normalizeClaim, POLICY_VERSION } from '@avs/verification-core';
import { CurrentUser, Db, JobsService, ZodPipe, type AuthUser } from '../common/common';
import { ownedClaim, ownedContentItem, ownedReport } from '../common/ownership';
import { GateService } from '../verification/gate.service';

@Controller()
export class ResearchController {
  constructor(
    private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly gate: GateService,
  ) {}

  @Post('content-items/:id/research')
  @HttpCode(202)
  async start(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedContentItem(this.db.client, u.id, id);
    const report = await this.db.client.researchReport.create({ data: { contentItemId: id, status: 'PENDING' } });
    await this.db.client.contentItem.update({ where: { id }, data: { status: 'RESEARCHING' } });
    const job = await this.jobs.start(u.id, 'RESEARCH', 'research', { type: 'ResearchReport', id: report.id }, { reportId: report.id });
    return { reportId: report.id, ...job };
  }

  @Get('research-reports/:id')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedReport(this.db.client, u.id, id);
    return this.db.client.researchReport.findUnique({
      where: { id },
      include: {
        claims: {
          orderBy: { createdAt: 'asc' },
          include: { evidence: { include: { source: true } }, reviews: { orderBy: { createdAt: 'desc' } } },
        },
      },
    });
  }

  @Get('research-reports/:id/sources')
  async sources(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedReport(this.db.client, u.id, id);
    return this.db.client.source.findMany({ where: { evidence: { some: { claim: { reportId: id } } } }, orderBy: { retrievedAt: 'desc' } });
  }

  @Get('research-reports/:id/claims')
  async claims(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedReport(this.db.client, u.id, id);
    return this.db.client.factClaim.findMany({ where: { reportId: id }, include: { evidence: { include: { source: true } } } });
  }

  /** Human-supplied source + evidence for a claim. Re-verification decides the status. */
  @Post('research-reports/:id/evidence')
  async addEvidence(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(AddEvidence)) b: z.infer<typeof AddEvidence>) {
    const report = await ownedReport(this.db.client, u.id, id);
    this.assertMutable(report.status);
    const claim = await ownedClaim(this.db.client, u.id, b.claimId);
    if (claim.reportId !== id) throw new ConflictException('Claim belongs to another report');

    const fp = fingerprint(b.url);
    const source = await this.db.client.source.upsert({
      where: { ownerId_fingerprint: { ownerId: u.id, fingerprint: fp } },
      update: { title: b.title, publisher: b.publisher },
      create: {
        ownerId: u.id,
        url: b.url,
        title: b.title,
        publisher: b.publisher,
        author: b.author,
        publishedAt: b.publishedAt,
        type: b.type,
        fingerprint: fp,
        metadata: { addedBy: 'human' },
      },
    });
    await audit(this.db.client, u.id, 'FactClaim', b.claimId, 'evidence_added', { sourceId: source.id, relation: b.relation });
    return this.db.client.claimEvidence.upsert({
      where: { claimId_sourceId: { claimId: b.claimId, sourceId: source.id } },
      update: { relation: b.relation, summary: b.summary, locator: b.locator },
      create: { claimId: b.claimId, sourceId: source.id, relation: b.relation, summary: b.summary, locator: b.locator },
    });
  }

  /** Exclude or flag a source for this report. Excluded evidence is ignored by verification. */
  @Post('research-reports/:id/sources/:sourceId/exclude')
  async exclude(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('sourceId') sourceId: string,
    @Body(new ZodPipe(ExcludeSourceSchema)) b: z.infer<typeof ExcludeSourceSchema>,
  ) {
    const report = await ownedReport(this.db.client, u.id, id);
    this.assertMutable(report.status);
    const r = await this.db.client.claimEvidence.updateMany({
      where: { sourceId, claim: { reportId: id } },
      data: { excluded: b.excluded, excludeReason: b.excluded ? b.reason : null },
    });
    await audit(this.db.client, u.id, 'ResearchReport', id, b.excluded ? 'source_excluded' : 'source_restored', { sourceId, reason: b.reason });
    return { updated: r.count };
  }

  @Get('research-reports/:id/audit')
  async auditTrail(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedReport(this.db.client, u.id, id);
    const claimIds = (await this.db.client.factClaim.findMany({ where: { reportId: id }, select: { id: true } })).map((c) => c.id);
    return this.db.client.auditEvent.findMany({
      where: {
        ownerId: u.id,
        OR: [
          { entityType: 'ResearchReport', entityId: id },
          { entityType: 'FactClaim', entityId: { in: claimIds } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post('research-reports/:id/verify')
  @HttpCode(202)
  async verify(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const report = await ownedReport(this.db.client, u.id, id);
    this.assertMutable(report.status);
    await this.db.client.contentItem.update({ where: { id: report.contentItemId }, data: { status: 'VERIFYING' } });
    return this.jobs.start(u.id, 'VERIFY', 'verify', { type: 'ResearchReport', id }, { reportId: id });
  }

  /** Editing a claim's meaning invalidates its verification (spec §5.4). */
  @Patch('claims/:id')
  async patchClaim(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(PatchClaim)) b: z.infer<typeof PatchClaim>) {
    const claim = await ownedClaim(this.db.client, u.id, id);
    this.assertMutable(claim.report.status);
    const textChanged = b.text !== undefined && normalizeClaim(b.text) !== claim.normalizedText;
    return this.db.client.factClaim.update({
      where: { id },
      data: {
        mandatory: b.mandatory,
        ...(textChanged && b.text
          ? { text: b.text, normalizedText: normalizeClaim(b.text), status: claim.type === 'CREATIVE' ? 'NOT_APPLICABLE' : 'UNVERIFIED' }
          : {}),
      },
    });
  }

  @Post('claims/:id/review')
  async review(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(Review)) b: z.infer<typeof Review>) {
    const claim = await ownedClaim(this.db.client, u.id, id);
    this.assertMutable(claim.report.status);
    const evidence = await this.db.client.claimEvidence.findMany({ where: { claimId: id, excluded: false }, select: { sourceId: true, relation: true } });

    let status: ClaimStatus = claim.status;
    const data: { status?: ClaimStatus; removed?: boolean; text?: string; normalizedText?: string } = {};
    switch (b.decision) {
      case 'APPROVE':
        if (claim.type !== 'CREATIVE' && !evidence.some((e) => e.relation === 'SUPPORTS')) {
          throw new ConflictException('A factual claim needs at least one supporting source before it can be approved.');
        }
        status = claim.type === 'CREATIVE' ? 'NOT_APPLICABLE' : 'VERIFIED';
        break;
      case 'REJECT':
        status = 'CONTRADICTED';
        break;
      case 'REMOVE':
        data.removed = true;
        break;
      case 'REWORD':
        status = 'UNVERIFIED';
        data.text = b.newText;
        data.normalizedText = normalizeClaim(b.newText);
        break;
    }
    data.status = status;

    const [, updated] = await this.db.client.$transaction([
      this.db.client.verificationReview.create({
        data: {
          claimId: id,
          reviewerType: 'HUMAN',
          reviewerId: u.id,
          decision: b.decision,
          resultingStatus: status,
          rationale: b.rationale,
          policyVersion: POLICY_VERSION,
          sourcesConsidered: evidence.map((e) => e.sourceId),
        },
      }),
      this.db.client.factClaim.update({ where: { id }, data }),
    ]);
    await audit(this.db.client, u.id, 'FactClaim', id, `review_${b.decision.toLowerCase()}`, { resultingStatus: status });
    return updated;
  }

  @Get('content-items/:id/gate')
  async gateStatus(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedContentItem(this.db.client, u.id, id);
    return this.gate.evaluate(id);
  }

  /** Freezes claims + evidence into an immutable snapshot that scripts reference. */
  @Post('research-reports/:id/finalize')
  async finalize(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const report = await ownedReport(this.db.client, u.id, id);
    this.assertMutable(report.status);
    // Locking with open items would freeze a report the script can never use.
    const pending = await this.gate.evaluate(report.contentItemId, { assumeFinalized: true });
    if (!pending.allowed) {
      const n = pending.blockers.length;
      throw new ConflictException({
        message: `Not ready to lock: ${n} item${n === 1 ? '' : 's'} still open. ${pending.blockers[0]!.reason}`,
        blockers: pending.blockers,
      });
    }
    const claims = await this.db.client.factClaim.findMany({
      where: { reportId: id },
      include: { evidence: { include: { source: true } }, reviews: true },
    });
    const snapshotId = randomUUID();
    const updated = await this.db.client.researchReport.update({
      where: { id },
      data: {
        status: 'FINALIZED',
        snapshotId,
        policyVersion: POLICY_VERSION,
        completedAt: new Date(),
        snapshot: JSON.parse(JSON.stringify({ snapshotId, policyVersion: POLICY_VERSION, takenAt: new Date(), claims })),
      },
    });
    const gate = await this.gate.evaluate(report.contentItemId);
    if (gate.allowed) {
      await this.db.client.contentItem.update({ where: { id: report.contentItemId }, data: { status: 'READY_FOR_SCRIPT' } });
      // Auto mode: the owner locked the facts themselves; the script and video follow by themselves.
      await continueAuto(this.db.client, this.jobs, u.id, report.contentItemId);
    }
    return { report: updated, gate };
  }

  private assertMutable(status: string) {
    if (status === 'FINALIZED') throw new ConflictException('This research report is finalized. Start a new research run to make changes.');
  }
}
