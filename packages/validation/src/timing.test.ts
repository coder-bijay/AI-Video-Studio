/** Scene timing: total vs the video's length, narration vs scene length, clips vs scene length. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSceneTiming, durationWindow, fitToDuration, speechSeconds } from '@avs/shared-types';

const s = (order: number, durationSec: number, narration = 'Hi there.', clipSec?: number) => ({ order, durationSec, narration, clipSec });

test('speech time: words for spaced languages, characters for dense scripts, faster pace is shorter', () => {
  assert.equal(speechSeconds(''), 0);
  assert.equal(speechSeconds('one two three four five six seven eight nine ten eleven twelve thirteen'), 5);
  assert.ok(speechSeconds('猫はとてもかわいいです') > 2);
  assert.ok(speechSeconds('a b c d e f g h', 1.5) < speechSeconds('a b c d e f g h'));
});

test('the scenes must add up to the video length (±10 %, at least ±1.5 s)', () => {
  assert.deepEqual(durationWindow(15), { min: 13.5, max: 16.5 });
  assert.deepEqual(durationWindow(60), { min: 54, max: 66 });
  assert.deepEqual(checkSceneTiming([s(1, 5), s(2, 5), s(3, 5)], 15), []);
  const over = checkSceneTiming([s(1, 10), s(2, 10)], 15);
  assert.equal(over[0]!.level, 'error');
  assert.match(over[0]!.message, /add up to 20 s, but this video is 15 s/);
  assert.equal(checkSceneTiming([s(1, 1), s(2, 14)], 15)[0]!.scene, 1, 'too-short scene');
});

test('narration that does not fit is an error (it would be cut); tight is a warning; only checked scenes count', () => {
  const long = 'This narration has far too many words to be spoken in the two seconds this scene has left for it.';
  const e = checkSceneTiming([s(1, 2, long), s(2, 13)], 15);
  assert.equal(e[0]!.level, 'error');
  assert.match(e[0]!.message, /would be cut off/);
  assert.deepEqual(checkSceneTiming([s(1, 2, long), s(2, 13)], 15, { checkNarration: new Set([2]) }), []);
  const tight = checkSceneTiming([s(1, 3, 'one two three four five six seven eight nine'), s(2, 12)], 15);
  assert.equal(tight[0]!.level, 'warning');
});

test('clips: shorter than the scene loops, longer is trimmed — both are warnings', () => {
  const w = checkSceneTiming([s(1, 5, 'Hi', 3), s(2, 5, 'Hi', 9), s(3, 5, 'Hi', 5)], 15);
  assert.deepEqual(
    w.map((x) => [x.scene, x.level]),
    [
      [1, 'warning'],
      [2, 'warning'],
    ],
  );
  assert.match(w[0]!.message, /play again/);
  assert.match(w[1]!.message, /only the first 5 s/);
});

test('fit to duration scales scenes to the exact length in half seconds', () => {
  const out = fitToDuration([s(1, 10), s(2, 10), s(3, 10)], 15);
  assert.equal(
    out.reduce((n, x) => n + x.durationSec, 0),
    15,
  );
  assert.ok(out.every((x) => x.durationSec >= 1.5));
});

test('auto mode makes room for each narration, keeping the total', async () => {
  const { fitNarration } = await import('@avs/shared-types');
  const long = 'This scene has a lot more to say than the others do, so it needs more time.';
  const out = fitNarration([s(1, 5, long), s(2, 5, 'Short.'), s(3, 5, 'Also short.')], 15);
  assert.equal(
    out.reduce((n, x) => n + x.durationSec, 0),
    15,
  );
  assert.ok(out[0]!.durationSec >= speechSeconds(long));
  assert.deepEqual(
    checkSceneTiming(out, 15).filter((i) => i.level === 'error'),
    [],
  );
  const fine = [s(1, 5), s(2, 5), s(3, 5)];
  assert.deepEqual(fitNarration(fine, 15), fine, 'already fits: unchanged');
});

test('a tight fit drops the breathing room instead of making the video longer', async () => {
  const { fitNarration } = await import('@avs/shared-types');
  // Three scenes of 13 words (5 s of speech each): they fit 15 s only without the extra breath.
  const words = 'one two three four five six seven eight nine ten eleven twelve thirteen.';
  const out = fitNarration([s(1, 4, words), s(2, 5, words), s(3, 6, words)], 15);
  assert.equal(
    out.reduce((n, x) => n + x.durationSec, 0),
    15,
  );
  assert.deepEqual(
    checkSceneTiming(out, 15).filter((i) => i.level === 'error'),
    [],
  );
});
