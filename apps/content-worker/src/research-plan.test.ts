import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEEPER_MAX_QUERIES, deeperQueries } from './research-plan';

test('unbacked facts first, then new planned queries and the topic; nothing tried twice', () => {
  const q = deeperQueries(
    ['lion pride size', 'Lion Sleep hours'],
    [
      { text: 'Lions live in prides.', status: 'VERIFIED' },
      { text: 'Lions sleep up to 20 hours a day.', status: 'UNVERIFIED' },
      { text: 'A lion roar carries 8 km.', status: 'CONTRADICTED' },
    ],
    'Lions',
    new Set(['lion pride size']),
  );
  assert.deepEqual(q, ['Lions sleep up to 20 hours a day.', 'A lion roar carries 8 km.', 'Lion Sleep hours', 'Lions']);
});

test('the list is capped', () => {
  const claims = Array.from({ length: 30 }, (_, i) => ({ text: `fact ${i}`, status: 'UNVERIFIED' }));
  assert.equal(deeperQueries([], claims, 't', new Set()).length, DEEPER_MAX_QUERIES);
});

test('deeper queries keep each unbacked fact on the subject', () => {
  const q = deeperQueries([], [{ text: 'They hunt at night', status: 'UNVERIFIED' }], 'owls', new Set());
  assert.equal(q[0], 'owls hunt at night');
});
