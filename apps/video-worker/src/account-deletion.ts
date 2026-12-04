/**
 * Phase 14 — erase an account the owner asked to delete (DELETE /users/me).
 *
 * Order: objects first, then rows. Every step is idempotent, so a retry after any failure
 * finishes the job; while the user row exists the job can always be re-run.
 *   1. every object under `<userId>/` (uploads, narration, renders, subtitles)
 *   2. Source rows (owner-scoped but not linked to User, so no cascade reaches them)
 *   3. the User row — cascades to projects, content, claims, videos, approvals, publish jobs,
 *      encrypted social tokens, provider credentials, sessions, audit and usage events
 *   4. a second object sweep for anything an in-flight render wrote meanwhile
 *
 * The job only acts on a user whose deletionRequestedAt is set, so a stray or replayed
 * payload cannot erase an account nobody asked to delete.
 */
import type { PrismaClient } from '@avs/database';

export interface AccountDeletionStore {
  /** null when the user no longer exists. */
  deletionRequestedAt(userId: string): Promise<Date | null | undefined>;
  deleteSources(userId: string): Promise<number>;
  deleteUser(userId: string): Promise<boolean>;
}

export interface AccountDeletionDeps {
  store: AccountDeletionStore;
  deleteOwnerObjects(userId: string): Promise<number>;
}

export type AccountDeletionResult = { status: 'deleted'; objects: number; sources: number } | { status: 'already-deleted' } | { status: 'not-requested' };

export async function runAccountDeletion(userId: string, deps: AccountDeletionDeps): Promise<AccountDeletionResult> {
  const requested = await deps.store.deletionRequestedAt(userId);
  if (requested === undefined) return { status: 'already-deleted' };
  if (requested === null) return { status: 'not-requested' };

  let objects = await deps.deleteOwnerObjects(userId);
  const sources = await deps.store.deleteSources(userId);
  await deps.store.deleteUser(userId);
  objects += await deps.deleteOwnerObjects(userId);
  return { status: 'deleted', objects, sources };
}

export function prismaAccountDeletionStore(db: PrismaClient): AccountDeletionStore {
  return {
    async deletionRequestedAt(userId) {
      const u = await db.user.findUnique({ where: { id: userId }, select: { deletionRequestedAt: true } });
      return u ? u.deletionRequestedAt : undefined;
    },
    async deleteSources(userId) {
      return (await db.source.deleteMany({ where: { ownerId: userId } })).count;
    },
    async deleteUser(userId) {
      // Re-checks the flag in the same statement so a cancelled request is never acted on.
      return (await db.user.deleteMany({ where: { id: userId, deletionRequestedAt: { not: null } } })).count === 1;
    },
  };
}
