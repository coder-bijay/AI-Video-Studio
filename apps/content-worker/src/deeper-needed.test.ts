import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deeperNeeded } from './autopilot';

const f = (status: string, mandatory = true) => ({ status, mandatory });

test('deeper round: under half backed', () => {
  assert.equal(deeperNeeded([f('VERIFIED'), f('UNVERIFIED'), f('UNVERIFIED')], null), true);
  assert.equal(deeperNeeded([f('VERIFIED'), f('VERIFIED'), f('UNVERIFIED')], null), false);
  assert.equal(deeperNeeded([], 5), false);
});

test('deeper round: fewer backed than the prompt asked for', () => {
  const facts = [f('VERIFIED'), f('VERIFIED'), f('VERIFIED'), f('UNVERIFIED'), f('UNVERIFIED')];
  assert.equal(deeperNeeded(facts, 5), true);
  assert.equal(deeperNeeded(facts, 3), false);
  // Asked for more than were found at all: the found ones are the bar.
  assert.equal(deeperNeeded([f('VERIFIED'), f('VERIFIED')], 5), false);
});

test('deeper round: a fact the request states is unbacked (only when the AI told facts apart)', () => {
  const facts = [f('VERIFIED', false), f('VERIFIED', false), f('UNVERIFIED', true)];
  assert.equal(deeperNeeded(facts, null), true);
  // Every fact "mandatory" (the default when the AI says nothing) is no signal.
  assert.equal(deeperNeeded([f('VERIFIED'), f('VERIFIED'), f('UNVERIFIED')], null), false);
});
