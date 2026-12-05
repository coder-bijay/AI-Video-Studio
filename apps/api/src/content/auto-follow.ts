import type { Prisma, PrismaClient } from '@avs/database';
import type { JobsService } from '../common/common';

/**
 * Auto mode after the owner edits a step: carry on from there by itself (a new script makes a new
 * video; locked facts get a script). Only for auto items; a stop is cleared, because the owner's
 * edit is usually the fix. Nothing happens for manual items. Returns whether auto mode continued.
 */
export async function continueAuto(
  db: PrismaClient,
  jobs: Pick<JobsService, 'start'>,
  ownerId: string,
  itemId: string,
  patch: Pick<Prisma.ContentItemUpdateManyMutationInput, 'status'> = {},
): Promise<boolean> {
  const r = await db.contentItem.updateMany({
    where: { id: itemId, mode: 'AUTO', project: { ownerId } },
    data: { ...patch, autoStage: null, autoError: null },
  });
  if (!r.count) return false;
  await jobs.start(ownerId, 'AUTOPILOT', 'autopilot', { type: 'ContentItem', id: itemId }, {});
  return true;
}

/** Statuses where an edited script means "make the video again". */
export const AFTER_SCRIPT = ['SCRIPTED', 'PRODUCING', 'IN_REVIEW', 'APPROVED', 'PUBLISHED'] as const;
