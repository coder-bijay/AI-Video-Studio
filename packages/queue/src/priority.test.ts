import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JOB_PRIORITY, JOB_QUEUE } from './index';

test('every job has a priority, and quick steps go before research in the content queue', () => {
  assert.deepEqual(Object.keys(JOB_PRIORITY).sort(), Object.keys(JOB_QUEUE).sort());
  assert.ok(JOB_PRIORITY.autopilot < JOB_PRIORITY.classify);
  assert.ok(JOB_PRIORITY.classify < JOB_PRIORITY.script);
  assert.ok(JOB_PRIORITY.script < JOB_PRIORITY.research);
  for (const p of Object.values(JOB_PRIORITY)) assert.ok(p >= 1 && Number.isInteger(p));
});
