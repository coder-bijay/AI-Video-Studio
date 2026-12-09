import type { Approval, Video } from '@uvs/database';

/**
 * Where a revision stands in review. Derived on every read rather than stored, so it can never
 * drift from the facts: an approval counts only for the exact revision and checksum it names,
 * while it is not revoked and no newer revision (other than a failed one) exists.
 */
export type ApprovalState = 'NOT_READY' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';

type VideoFacts = Pick<Video, 'id' | 'revision' | 'status' | 'checksum'>;

export function activeApproval(video: VideoFacts, approvals: Approval[]): Approval | null {
  return (
    approvals.find(
      (a) =>
        a.videoId === video.id &&
        a.decision === 'APPROVED' &&
        !a.revokedAt &&
        a.revision === video.revision &&
        !!video.checksum &&
        a.checksum === video.checksum,
    ) ?? null
  );
}

export function approvalState(
  video: VideoFacts,
  approvals: Approval[],
  newerRevisionExists: boolean,
): ApprovalState {
  if (newerRevisionExists) return 'SUPERSEDED';
  if (video.status !== 'READY' || !video.checksum) return 'NOT_READY';
  if (activeApproval(video, approvals)) return 'APPROVED';
  const latest = approvals
    .filter((a) => a.videoId === video.id)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return latest?.decision === 'REJECTED' ? 'REJECTED' : 'PENDING';
}

export const toApprovalView = (a: Approval) => ({
  id: a.id,
  videoId: a.videoId,
  revision: a.revision,
  checksum: a.checksum,
  /** Every file the decision covers, by format (main file included). */
  formatChecksums: (a.formatChecksums ?? null) as Record<string, string> | null,
  decision: a.decision,
  comment: a.comment,
  reviewerId: a.reviewerId,
  createdAt: a.createdAt.toISOString(),
  revokedAt: a.revokedAt?.toISOString() ?? null,
  revokedReason: a.revokedReason,
  supersededByRevision: a.supersededByRevision,
});
export type ApprovalView = ReturnType<typeof toApprovalView>;
