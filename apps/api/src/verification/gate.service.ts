import { Injectable } from '@nestjs/common';
import { evaluateScriptGate, type GateResult } from '@avs/verification-core';
import type { ContentType } from '@avs/shared-types';
import { Db } from '../common/common';

/** Server-side verification gate. The UI may show it, but only this decides. */
@Injectable()
export class GateService {
  constructor(private readonly db: Db) {}

  async evaluate(contentItemId: string): Promise<GateResult & { reportId: string | null; snapshotId: string | null }> {
    const item = await this.db.client.contentItem.findUniqueOrThrow({ where: { id: contentItemId } });
    const report = await this.db.client.researchReport.findFirst({
      where: { contentItemId },
      orderBy: { createdAt: 'desc' },
      include: { claims: { include: { reviews: { where: { reviewerType: 'HUMAN' }, select: { id: true } } } } },
    });

    const result = evaluateScriptGate({
      contentType: (item.contentType ?? 'FACTUAL') as ContentType,
      reportFinalized: report?.status === 'FINALIZED',
      snapshotId: report?.snapshotId ?? null,
      safetyChecksPassed: item.safetyChecked,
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
