import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitSceneDurations, MIN_SCENE_SEC } from './duration';

const sum = (s: { durationSec: number }[]) => s.reduce((n, x) => n + x.durationSec, 0);

test('scales a too-long script down to the requested length', () => {
  const out = fitSceneDurations([{ durationSec: 20 }, { durationSec: 30 }, { durationSec: 25 }], 30);
  assert.equal(sum(out), 30);
  assert.ok(out[1]!.durationSec > out[0]!.durationSec, 'keeps relative pacing');
});

test('scales a too-short script up', () => {
  assert.equal(sum(fitSceneDurations([{ durationSec: 3 }, { durationSec: 3 }], 60)), 60);
});

test('leaves a script within 10 % alone and never mutates the input', () => {
  const input = [{ durationSec: 31 }, { durationSec: 31 }];
  const out = fitSceneDurations(input, 60);
  assert.deepEqual(out, input);
  assert.notEqual(out[0], input[0]);
});

test('no scene goes below the readable minimum', () => {
  const out = fitSceneDurations([{ durationSec: 1 }, { durationSec: 100 }, { durationSec: 1 }], 15);
  assert.ok(out.every((s) => s.durationSec >= MIN_SCENE_SEC));
  assert.equal(sum(out), 15);
});

test('handles empty and degenerate input', () => {
  assert.deepEqual(fitSceneDurations([], 30), []);
  assert.equal(sum(fitSceneDurations([{ durationSec: 0 }, { durationSec: 0 }], 20)), 20);
  assert.deepEqual(fitSceneDurations([{ durationSec: 5 }], 0), [{ durationSec: 5 }]);
});
