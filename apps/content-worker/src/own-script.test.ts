import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownScriptVersion } from './own-script';

const SCRIPT = `Hook: Lions can fly over mountains.
Scene 1
Narration: Lions live in Africa. They live in groups called prides.
Scene 2
Narration: Lions sleep up to 20 hours a day.
CTA: Follow for more!
Hashtags: #lions`;

test('own script: words kept, valid structured script', () => {
  const s = ownScriptVersion(SCRIPT, []);
  assert.deepEqual(
    s.scenes.map((x) => x.narration),
    ['Lions can fly over mountains.', 'Lions live in Africa. They live in groups called prides.', 'Lions sleep up to 20 hours a day.', 'Follow for more!'],
  );
  assert.deepEqual(s.changes, []);
  assert.deepEqual(s.metadata.hashtags, ['#lions']);
});

test('own script with fact check: unbacked sentences removed (hook too) and listed', () => {
  const s = ownScriptVersion(SCRIPT, [{ text: 'Lions can fly over mountains' }, { text: 'Lions sleep up to 20 hours a day' }]);
  assert.deepEqual(
    s.scenes.map((x) => x.narration),
    ['Lions live in Africa. They live in groups called prides.', 'Follow for more!'],
  );
  assert.equal(s.changes!.length, 2);
  // The removed hook is not kept as the opening line.
  assert.equal(s.hook, 'Lions live in Africa. They live in groups called prides.');
  assert.equal(s.cta, 'Follow for more!');
});
