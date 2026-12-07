import { Injectable } from '@nestjs/common';
import { evaluateScriptGate, type GateResult } from '@avs/verification-core';
import type { ContentType } from '@avs/shared-types';
import { Db } from '../common/common';

/** Server-side verification gate. The UI may show it, but only this decides. */
@Injectable()
export class GateService {
  constructor(private readonly db: Db) {}

  /**
   * `assumeFinalized` answers "would the gate open if these facts were locked now?", so
   * locking can be refused while a fact or the safety review is still open.
   */
  async evaluate(
    contentItemId: string,
    opts: { assumeFinalized?: boolean } = {},
  ): Promise<GateResult & { reportId: string | null; snapshotId: string | null }> {
    const item = await this.db.client.contentItem.findUniqueOrThrow({ where: { id: contentItemId } });
    const report = await this.db.client.researchReport.findFirst({
      where: { contentItemId },
      orderBy: { createdAt: 'desc' },
      include: { claims: { include: { reviews: { where: { reviewerType: 'HUMAN' }, select: { id: true } } } } },
    });

    const result = evaluateScriptGate({
      contentType: (item.contentType ?? 'FACTUAL') as ContentType,
      reportFinalized: opts.assumeFinalized ? !!report : report?.status === 'FINALIZED',
      snapshotId: opts.assumeFinalized ? (report ? (report.snapshotId ?? 'pending') : null) : (report?.snapshotId ?? null),
      safetyChecksPassed: item.safetyChecked,
      factCheck: item.factCheck,
      claims: (report?.claims ?? []).map((c) => ({
        id: c.id,
        text: c.text,
        type: c.type,
        status: c.status,
        mandatory: c.mandatory,
        removed: c.removed,
        riskLevel: c.riskLevel,
        hasHumanDecision: c.reviews.length > 0,
      })),
    });
    return { ...result, reportId: report?.id ?? null, snapshotId: report?.snapshotId ?? null };
  }
}
