/** Auto mode chooses transitions: fades between scenes, cuts where a fade would not fit. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoTransitions } from './templates';

test('fade by default, cut when a scene is short or the script asks for a cut, nothing after the last scene', () => {
  const out = autoTransitions([
    { durationSec: 5, transition: null },
    { durationSec: 5, transition: 'hard cut' },
    { durationSec: 5, transition: 'crossfade' },
    { durationSec: 2, transition: 'crossfade' },
    { durationSec: 5, transition: 'fade' },
  ]);
  assert.deepEqual(
    out.map((s) => s.transition),
    ['fade', 'cut', 'cut', 'cut', null],
  );
  assert.deepEqual(autoTransitions([]), []);
});
