/**
 * Re-render on the same revision, or as a new one.
 *
 * Approval binds to one immutable revision + checksum, so only a revision that nobody has approved
 * or posted may be rendered again in place: its old output (video, captions, thumbnail) is removed
 * and the revision renders afresh with a new checksum. An approved or posted revision is never
 * touched; changes to it always become a new revision that needs its own approval.
 */
import type { PrismaClient } from '@avs/database';

export type RenderTarget = 'new' | 'same';

const BUSY = new Set(['QUEUED', 'GENERATING_ASSETS', 'RENDERING', 'VALIDATING']);

export interface RevisionState {
  revision: number;
  renderStatus: string;
  approvals: { revision: number; decision: string }[];
  publishJobs: number;
}

/** Why this revision cannot be rendered again in place; null when it can. */
export function sameRevisionBlocked(v: RevisionState): string | null {
  if (v.approvals.some((a) => a.revision === v.revision && a.decision === 'APPROVED')) {
    return `Revision ${v.revision} is approved, so it stays exactly as approved. Save the changes as a new revision.`;
  }
  if (v.publishJobs > 0) return `Revision ${v.revision} was posted, so it stays as posted. Save the changes as a new revision.`;
  if (BUSY.has(v.renderStatus)) return `Revision ${v.revision} is still rendering. Wait for it to finish, then try again.`;
  return null;
}

export interface RerenderStorage {
  deleteKeys(ownerId: string, keys: string[]): Promise<number>;
}

/**
 * Clears a revision's render output so it can render again: the files the renderer made for it
 * (video, captions, thumbnail) go from storage and the library; narration audio is kept, so an
 * unchanged line is not paid for twice. The caller has already checked sameRevisionBlocked.
 */
export async function clearRenderOutput(db: PrismaClient, storage: RerenderStorage, ownerId: string, videoId: string): Promise<void> {
  const outputs = await db.asset.findMany({
    where: { ownerId, provider: { in: ['ffmpeg', 'avs'] }, generation: { path: ['videoId'], equals: videoId }, scenes: { none: {} } },
    select: { id: true, storageKey: true },
  });
  await db.$transaction([
    db.asset.deleteMany({ where: { id: { in: outputs.map((a) => a.id) } } }),
    db.videoFormat.deleteMany({ where: { videoId } }),
    db.video.update({
      where: { id: videoId },
      data: { renderStatus: 'QUEUED', storageKey: null, checksum: null, durationSec: null, validation: [], error: null, mediaPurgedAt: null },
    }),
  ]);
  // Files after rows: a failed delete leaves an orphan file, never a row pointing at nothing.
  if (outputs.length)
    await storage
      .deleteKeys(
        ownerId,
        outputs.map((a) => a.storageKey),
      )
      .catch(() => 0);
}
