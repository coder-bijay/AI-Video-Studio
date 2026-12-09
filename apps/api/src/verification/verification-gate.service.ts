import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@uvs/database';
import { claimsHash, evaluateGate, type GateIssue } from '@uvs/verification-core';
import { AppError } from '../common/errors.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { PRISMA } from '../infra/tokens.js';

export interface GateStatus {
  allowed: boolean;
  /** UNCHECKED: fact-checking is off for this video (the AI writes facts under careful rules). */
  path: 'FACTUAL' | 'FICTIONAL' | 'UNCHECKED';
  contentType: string | null;
  reportId: string | null;
  verificationSnapshotId: string | null;
  issues: GateIssue[];
}

/**
 * The server-side generation gate (P06-BE-06, PRD §5.4). Every factual script-generation path
 * must call `assertAllowed`; the UI only displays the same result. Fact-checking is optional per
 * video (owner decision 2026-12-07); when it is on, nothing here is relaxed.
 */
@Injectable()
export class VerificationGateService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async check(ownerId: string, contentItemId: string, snapshotId?: string): Promise<GateStatus> {
    const item = assertFound(
      await this.prisma.contentItem.findFirst({ where: ownedById(contentItemId, ownerId) }),
      'Content item',
    );
    // Unclassified content is treated as factual: the strict path is the default.
    const base = { contentType: item.contentType, reportId: null, verificationSnapshotId: null };
    if (item.contentType === 'FICTIONAL')
      return { ...base, allowed: true, path: 'FICTIONAL', issues: [] };
    if (!item.factCheck) return { ...base, allowed: true, path: 'UNCHECKED', issues: [] };

    const report = await this.prisma.researchReport.findFirst({
      where: { ownerId, contentItemId: item.id, status: 'COMPLETED' },
      orderBy: { createdAt: 'desc' },
    });
    if (!report)
      return {
        ...base,
        allowed: false,
        path: 'FACTUAL',
        issues: [{ code: 'NO_RESEARCH', message: 'Research has not been completed' }],
      };

    const [claims, snap, research] = await Promise.all([
      this.prisma.factClaim.findMany({
        where: { ownerId, reportId: report.id },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.verificationSnapshot.findFirst({
        where: { ownerId, reportId: report.id },
        orderBy: { version: 'desc' },
      }),
      this.prisma.researchSnapshot.findFirst({
        where: { reportId: report.id },
        orderBy: { version: 'desc' },
      }),
    ]);
    const live = evaluateGate({ contentType: item.contentType, claims });
    const issues: GateIssue[] = [...live.issues];
    if (!snap) {
      issues.unshift({ code: 'NO_VERIFICATION', message: 'Verification has not been finalised' });
    } else if (
      snap.claimsHash !== claimsHash(claims) ||
      snap.researchSnapshotId !== research?.id ||
      (snapshotId !== undefined && snapshotId !== snap.id)
    ) {
      issues.unshift({
        code: 'STALE_VERIFICATION',
        message: 'Claims or evidence changed after verification was finalised. Finalise again.',
      });
    }
    return {
      contentType: item.contentType,
      reportId: report.id,
      verificationSnapshotId: snap?.id ?? null,
      allowed: issues.length === 0 && !!snap?.passed,
      path: 'FACTUAL',
      issues,
    };
  }

  /** Throws 422 VERIFICATION_GATE_BLOCKED with the exact issues unless generation may proceed. */
  async assertAllowed(ownerId: string, contentItemId: string, snapshotId?: string) {
    const gate = await this.check(ownerId, contentItemId, snapshotId);
    if (!gate.allowed)
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'VERIFICATION_GATE_BLOCKED',
        'Factual claims must be verified before generating a script',
        { issues: gate.issues },
      );
    return gate;
  }
}
