/** Which failures auto mode retries by itself, and how long it waits. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retryDelayMs, retryWait } from '@avs/queue';
import { LOST_STEP } from './autopilot';

test('passing failures wait 2, 10, then 30 minutes; then the owner decides', () => {
  for (const m of [
    'Text AI request to x failed with status 503',
    'status 429',
    'The model is overloaded',
    'fetch failed',
    'connect ECONNRESET',
    'Request timed out',
  ]) {
    assert.equal(retryDelayMs(new Error(m), 0), 2 * 60_000, m);
  }
  assert.equal(retryDelayMs(new Error('status 503'), 1), 10 * 60_000);
  assert.equal(retryDelayMs(new Error('status 503'), 2), 30 * 60_000);
  assert.equal(retryDelayMs(new Error('status 503'), 3), null);
});

test('a used-up daily limit waits until it resets (plus 10 minutes)', () => {
  const daily = new Error("The text AI's free daily limit is used up. It resets in about 5 hours. Add billing to the AI account or try again later.");
  assert.equal(retryDelayMs(daily, 0), (5 * 60 + 10) * 60_000);
  assert.equal(retryDelayMs(new Error("The text AI's free daily limit is used up. Add billing."), 0), 70 * 60_000, 'unknown reset: an hour');
  assert.equal(retryDelayMs(daily, 3), null);
});

test('failures that need the owner are never retried by themselves', () => {
  for (const m of ['invalid script format', 'Unsafe content', 'status 401', 'status 400', 'No checked fact is left'])
    assert.equal(retryDelayMs(new Error(m), 0), null, m);
  assert.equal(retryDelayMs('weird', 0), null);
});

test('the wait reads naturally', () => {
  assert.equal(retryWait(2 * 60_000), 'Auto mode tries again by itself in about 2 minutes');
  assert.equal(retryWait(310 * 60_000), 'Auto mode tries again by itself in about 5 hours');
});

test('a step whose worker died (lost or stalled) is a passing failure: retried by itself', () => {
  assert.equal(retryDelayMs(new Error(LOST_STEP), 0), 2 * 60_000);
  assert.equal(retryDelayMs(new Error('job stalled more than allowable limit'), 0), 2 * 60_000);
});
