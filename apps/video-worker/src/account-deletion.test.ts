/** Phase 14 — account deletion: only when requested, objects before rows, retry-safe. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAccountDeletion, type AccountDeletionStore } from './account-deletion';

function fake(requested: Date | null | undefined, over: Partial<AccountDeletionStore> = {}) {
  const calls: string[] = [];
  let objectsLeft = 3;
  const store: AccountDeletionStore = {
    async deletionRequestedAt(id) {
      calls.push(`check:${id}`);
      return requested;
    },
    async deleteSources(id) {
      calls.push(`sources:${id}`);
      return 2;
    },
    async deleteUser(id) {
      calls.push(`user:${id}`);
      requested = undefined;
      return true;
    },
    ...over,
  };
  const deleteOwnerObjects = async (id: string) => {
    calls.push(`objects:${id}`);
    const n = objectsLeft;
    objectsLeft = 1; // an in-flight render wrote one more object after the first sweep
    return n;
  };
  return { calls, deps: { store, deleteOwnerObjects } };
}

test('a requested deletion removes objects, sources, the user, then sweeps objects again', async () => {
  const { calls, deps } = fake(new Date());
  assert.deepEqual(await runAccountDeletion('u1', deps), { status: 'deleted', objects: 4, sources: 2 });
  assert.deepEqual(calls, ['check:u1', 'objects:u1', 'sources:u1', 'user:u1', 'objects:u1']);
});

test('an account nobody asked to delete is left alone', async () => {
  const { calls, deps } = fake(null);
  assert.deepEqual(await runAccountDeletion('u1', deps), { status: 'not-requested' });
  assert.deepEqual(calls, ['check:u1']);
});

test('a replayed job for an already-erased account is a no-op', async () => {
  const { calls, deps } = fake(undefined);
  assert.deepEqual(await runAccountDeletion('u1', deps), { status: 'already-deleted' });
  assert.deepEqual(calls, ['check:u1']);
});

test('a storage failure stops before any row is deleted, so the retry can finish', async () => {
  const { calls, deps } = fake(new Date());
  const failing = { ...deps, deleteOwnerObjects: async () => Promise.reject(new Error('s3 down')) };
  await assert.rejects(runAccountDeletion('u1', failing), /s3 down/);
  assert.deepEqual(calls, ['check:u1'], 'user row kept: the job can be retried');
  assert.equal((await runAccountDeletion('u1', deps)).status, 'deleted');
});
