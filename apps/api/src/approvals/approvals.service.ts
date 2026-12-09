import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Asset, PrismaClient, Video, VideoFormat } from '@uvs/database';
import type { ObjectStorage } from '@uvs/storage';
import type { ApproveRevision, RejectRevision } from '@uvs/validation';
import { AppError, conflict } from '../common/errors.js';
import { assertFound } from '../common/owner-scope.js';
import { PRISMA, STORAGE } from '../infra/tokens.js';
import { MediaService } from '../media/media.service.js';
import { cancelPendingPublishes } from '../publishing/pending.js';
import { activeApproval, approvalState, toApprovalView } from './approval-state.js';

type VideoRow = Video & {
  outputAsset: Asset | null;
  formats: (VideoFormat & { outputAsset: Asset })[];
};

/** The main file's preset key (older videos recorded only the size). */
const mainPreset = (v: Video) => (v.settings as { preset?: string }).preset ?? 'main';

/** Every file of a revision by format: the snapshot an approval is bound to. */
export const formatChecksums = (v: VideoRow) =>
  Object.fromEntries([
    [mainPreset(v), v.checksum ?? ''],
    ...v.formats.map((f) => [f.preset, f.checksum]),
  ]) as Record<string, string>;

/**
 * Review decisions on exact video revisions (PRD §8, P10-BE-01..04). Approval is bound to the
 * revision number and the SHA-256 of the MP4, is re-checked against the stored file, and never
 * moves to another revision.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(STORAGE) private readonly storage: Pick<ObjectStorage, 'sha256'>,
    private readonly media: MediaService,
  ) {}

  private async video(ownerId: string, id: string): Promise<VideoRow> {
    return assertFound(
      await this.prisma.video.findFirst({
        where: { id, ownerId },
        include: { outputAsset: true, formats: { include: { outputAsset: true } } },
      }),
      'Video',
    );
  }

  /** A newer revision supersedes this one unless that render failed. */
  private async newerRevision(v: Video) {
    return this.prisma.video.findFirst({
      where: {
        contentItemId: v.contentItemId,
        revision: { gt: v.revision },
        status: { not: 'FAILED' },
      },
      orderBy: { revision: 'desc' },
      select: { revision: true },
    });
  }

  /** Every stored MP4 of the revision must still hash to the checksum recorded at render time. */
  private async assertStoredFileIntact(v: VideoRow) {
    const files = [
      { key: v.outputAsset?.storageKey, checksum: v.checksum },
      ...v.formats.map((f) => ({ key: f.outputAsset.storageKey, checksum: f.checksum })),
    ];
    for (const f of files) {
      const actual = f.key ? await this.storage.sha256(f.key).catch(() => null) : null;
      if (!actual || actual !== f.checksum)
        throw conflict(
          'OUTPUT_TAMPERED',
          'The stored video file no longer matches this revision. Render it again.',
        );
    }
  }

  /** Checks shared by approve and reject: the request names exactly the file being decided on. */
  private async reviewable(ownerId: string, videoId: string, revision: number, checksum: string) {
    const v = await this.video(ownerId, videoId);
    if (v.revision !== revision)
      throw conflict('REVISION_MISMATCH', `This video is revision ${String(v.revision)}`);
    const validation = v.validation as { passed?: boolean } | null;
    const requested = (v.settings as { extraOutputs?: unknown[] }).extraOutputs?.length ?? 0;
    if (
      v.status !== 'READY' ||
      !v.checksum ||
      !validation?.passed ||
      v.formats.length !== requested ||
      v.formats.some((f) => !(f.validation as { passed?: boolean }).passed)
    )
      throw conflict(
        'VIDEO_NOT_READY',
        'Only a rendered video that passed its checks, in every format, can be reviewed',
      );
    if (checksum !== v.checksum)
      throw conflict(
        'CHECKSUM_MISMATCH',
        'The checksum does not match this revision. Reload and review the current file.',
      );
    const newer = await this.newerRevision(v);
    if (newer)
      throw conflict(
        'REVISION_SUPERSEDED',
        `Revision ${String(newer.revision)} replaces this one; review that instead`,
      );
    return v;
  }

  async approve(
    ownerId: string,
    videoId: string,
    revision: number,
    dto: ApproveRevision,
    reviewerId: string,
  ) {
    const v = await this.reviewable(ownerId, videoId, revision, dto.checksum);
    // The verification gate still applies at approval time (claims may have been re-checked since).
    await this.media.producibleVersion(ownerId, v.scriptVersionId);
    await this.assertStoredFileIntact(v);
    try {
      const approval = await this.prisma.$transaction(async (tx) => {
        const a = await tx.approval.create({
          data: {
            ownerId,
            contentItemId: v.contentItemId,
            videoId: v.id,
            revision: v.revision,
            checksum: v.checksum ?? '',
            formatChecksums: formatChecksums(v),
            decision: 'APPROVED',
            comment: dto.comment,
            reviewerId,
          },
        });
        await tx.contentItem.updateMany({
          where: { id: v.contentItemId, ownerId, status: { not: 'ARCHIVED' } },
          data: { status: 'APPROVED' },
        });
        return a;
      });
      return toApprovalView(approval);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002')
        throw conflict('ALREADY_APPROVED', 'This revision is already approved');
      throw err;
    }
  }

  /** Rejecting also withdraws a standing approval of the same revision. */
  async reject(
    ownerId: string,
    videoId: string,
    revision: number,
    dto: RejectRevision,
    reviewerId: string,
  ) {
    const v = await this.reviewable(ownerId, videoId, revision, dto.checksum);
    const now = new Date();
    const approval = await this.prisma.$transaction(async (tx) => {
      await tx.approval.updateMany({
        where: { videoId: v.id, decision: 'APPROVED', revokedAt: null },
        data: { revokedAt: now, revokedReason: 'Rejected after approval' },
      });
      const a = await tx.approval.create({
        data: {
          ownerId,
          contentItemId: v.contentItemId,
          videoId: v.id,
          revision: v.revision,
          checksum: v.checksum ?? '',
          formatChecksums: formatChecksums(v),
          decision: 'REJECTED',
          comment: dto.comment,
          reviewerId,
          createdAt: now,
        },
      });
      await tx.contentItem.updateMany({
        where: { id: v.contentItemId, ownerId, status: { in: ['IN_REVIEW', 'APPROVED'] } },
        data: { status: 'DRAFT' },
      });
      await cancelPendingPublishes(
        tx,
        { ownerId, contentItemId: v.contentItemId, videoId: v.id },
        `Revision ${String(v.revision)} was rejected, so it can no longer be published`,
      );
      return a;
    });
    return toApprovalView(approval);
  }

  /** Review status and decision history of one revision. */
  async forVideo(ownerId: string, videoId: string) {
    const v = await this.video(ownerId, videoId);
    const [approvals, newer] = await Promise.all([
      this.prisma.approval.findMany({
        where: { ownerId, videoId: v.id },
        orderBy: { createdAt: 'desc' },
      }),
      this.newerRevision(v),
    ]);
    const active = activeApproval(v, approvals);
    return {
      videoId: v.id,
      revision: v.revision,
      checksum: v.checksum,
      state: approvalState(v, approvals, !!newer),
      supersededBy: newer?.revision ?? null,
      approval: active ? toApprovalView(active) : null,
      history: approvals.map(toApprovalView),
    };
  }

  /** Audit trail of every decision on a content item, newest first. */
  async history(ownerId: string, itemId: string) {
    assertFound(
      await this.prisma.contentItem.findFirst({ where: { id: itemId, ownerId } }),
      'Content item',
    );
    const rows = await this.prisma.approval.findMany({
      where: { ownerId, contentItemId: itemId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toApprovalView);
  }

  /**
   * The publishing guard (P10-BE-04). Publishing code must call this with the revision and
   * checksum it is about to send; it fails unless that exact file holds a standing approval.
   * With `format`, the file sent is that extra format: it must be one the approval covers, with
   * the same checksum it had when approved.
   */
  async assertPublishable(
    ownerId: string,
    videoId: string,
    revision: number,
    checksum?: string,
    format?: string | null,
  ) {
    const v = await this.video(ownerId, videoId);
    const blocked = (code: string, message: string) =>
      new AppError(HttpStatus.CONFLICT, code, message);
    if (v.revision !== revision)
      throw blocked('REVISION_MISMATCH', `This video is revision ${String(v.revision)}`);
    if (v.status !== 'READY' || !v.checksum)
      throw blocked('NOT_APPROVED', 'This revision has not been rendered');
    if (checksum !== undefined && checksum !== v.checksum)
      throw blocked('CHECKSUM_MISMATCH', 'The checksum does not match this revision');
    const newer = await this.newerRevision(v);
    if (newer)
      throw blocked(
        'APPROVAL_STALE',
        `Revision ${String(newer.revision)} replaced this one; approve that revision to publish`,
      );
    const approvals = await this.prisma.approval.findMany({ where: { ownerId, videoId: v.id } });
    const active = activeApproval(v, approvals);
    if (!active) {
      const revoked = approvals.some((a) => a.decision === 'APPROVED' && a.revokedAt);
      throw revoked
        ? blocked('APPROVAL_STALE', 'The approval for this revision was withdrawn')
        : blocked('NOT_APPROVED', `Revision ${String(v.revision)} has not been approved`);
    }
    let file: VideoFormat | null = null;
    if (format && format !== mainPreset(v)) {
      file = v.formats.find((f) => f.preset === format) ?? null;
      if (!file)
        throw blocked('FORMAT_NOT_FOUND', `Revision ${String(v.revision)} has no ${format} file`);
      const covered = (active.formatChecksums ?? {}) as Record<string, string>;
      if (covered[format] !== file.checksum)
        throw blocked(
          'APPROVAL_STALE',
          `The approval of revision ${String(v.revision)} does not cover this ${format} file`,
        );
    }
    await this.media.producibleVersion(ownerId, v.scriptVersionId);
    await this.assertStoredFileIntact(v);
    return { video: v, approval: toApprovalView(active), format: file };
  }

  /** Read-only form of the guard for the UI. */
  async publishability(ownerId: string, videoId: string, revision: number) {
    try {
      const { approval } = await this.assertPublishable(ownerId, videoId, revision);
      return { publishable: true as const, approval, code: null, message: null };
    } catch (err) {
      if (err instanceof AppError && err.getStatus() !== 404) {
        const body = err.getResponse() as { code: string; message: string };
        return {
          publishable: false as const,
          approval: null,
          code: body.code,
          message: body.message,
        };
      }
      throw err;
    }
  }
}
