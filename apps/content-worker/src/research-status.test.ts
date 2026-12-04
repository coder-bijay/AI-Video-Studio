import assert from 'node:assert/strict';
import test from 'node:test';
import { JobCancelledError } from '@avs/database';
import { failureReason, trackResearch, type ResearchReportStore, type ResearchStatus } from './research-status';

function memStore(initial: ResearchStatus | null) {
  const s = { status: initial, error: null as string | null, calls: [] as string[] };
  const store: ResearchReportStore = {
    status: async () => s.status,
    markRunning: async () => {
      s.calls.push('running');
      s.status = 'RUNNING';
      s.error = null;
    },
    markFailed: async (_id, reason) => {
      s.calls.push('failed');
      s.status = 'FAILED';
      s.error = reason;
    },
  };
  return { s, store };
}

test('a successful attempt is marked running and not failed', async () => {
  const { s, store } = memStore('PENDING');
  assert.equal(
    await trackResearch(store, 'r1', async () => {
      s.status = 'AWAITING_REVIEW';
    }),
    'ran',
  );
  assert.deepEqual(s.calls, ['running']);
  assert.equal(s.status, 'AWAITING_REVIEW');
});

test('a failing attempt leaves the report FAILED with the reason, and still throws for retry', async () => {
  const { s, store } = memStore('PENDING');
  await assert.rejects(
    trackResearch(store, 'r1', async () => {
      throw new Error('Wikipedia is rate-limiting this server (429)');
    }),
    /429/,
  );
  assert.equal(s.status, 'FAILED');
  assert.match(s.error!, /429/);
});

test('a retry after a failure runs again and clears the reason', async () => {
  const { s, store } = memStore('FAILED');
  s.error = 'earlier';
  await trackResearch(store, 'r1', async () => {
    assert.equal(s.status, 'RUNNING');
    assert.equal(s.error, null);
  });
});

test('cancellation is recorded as a failure with a clear reason', async () => {
  const { s, store } = memStore('RUNNING');
  await assert.rejects(
    trackResearch(store, 'r1', async () => {
      throw new JobCancelledError();
    }),
  );
  assert.equal(s.status, 'FAILED');
  assert.match(s.error!, /cancelled/i);
});

test('redelivery for a report already in review, finalized or deleted does nothing', async () => {
  for (const st of ['AWAITING_REVIEW', 'FINALIZED', null] as const) {
    const { s, store } = memStore(st);
    let ran = false;
    assert.equal(
      await trackResearch(store, 'r1', async () => {
        ran = true;
      }),
      'skipped',
    );
    assert.equal(ran, false);
    assert.deepEqual(s.calls, []);
  }
});

test('failure reasons are bounded and never carry URL credentials', () => {
  assert.equal(failureReason(new Error('x'.repeat(900))).length, 500);
  assert.equal(failureReason(new Error('connect to postgres://app:s3cret@db:5432/x failed')), 'connect to postgres://<redacted>@db:5432/x failed');
  assert.equal(failureReason('weird'), 'Unknown error');
});
