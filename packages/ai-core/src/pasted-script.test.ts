import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePastedScript, plainScriptLine, removeUnbackedSentences, sentenceStatesClaim, splitNarration } from './pasted-script';

const CHATBOT_SCRIPT = `Sure! Here's your 60-second script:

**Video title:** Lions for Kids

**Hook:** Did you know lions sleep most of the day?

### Scene 1 (0:00–0:08)
**Visual:** A lion yawning in tall grass
**Narration:** Lions are big cats that live in Africa. They live in groups called prides.
**On-screen text:** Meet the lion!

### Scene 2 (0:08–0:16)
[Close-up of a lion cub]
Lion cubs love to play. They pounce on their brothers and sisters.
(SFX: soft roar)

**CTA:** Follow for more animal facts!

**Description:** A gentle look at lions for young viewers.
Made for curious kids.

Hashtags: #lions #kids #animals
#wildlife`;

test('labelled script: keeps the words exactly and reads every part', () => {
  const s = parsePastedScript(CHATBOT_SCRIPT);
  assert.equal(s.title, 'Lions for Kids');
  assert.equal(s.hook, 'Did you know lions sleep most of the day?');
  assert.equal(s.cta, 'Follow for more animal facts!');
  assert.equal(s.metadata.description, 'A gentle look at lions for young viewers. Made for curious kids.');
  assert.deepEqual(s.metadata.hashtags, ['#lions', '#kids', '#animals', '#wildlife']);
  const spoken = s.scenes.map((x) => x.narration);
  assert.deepEqual(spoken, [
    'Did you know lions sleep most of the day?',
    'Lions are big cats that live in Africa. They live in groups called prides.',
    'Lion cubs love to play. They pounce on their brothers and sisters.',
    'Follow for more animal facts!',
  ]);
  assert.equal(s.scenes[1]!.visualPrompt, 'A lion yawning in tall grass');
  assert.equal(s.scenes[1]!.onScreenText, 'Meet the lion!');
  assert.equal(s.scenes[2]!.visualPrompt, 'Close-up of a lion cub');
  // The preamble, the scene headings and the sound note are never spoken.
  assert.ok(!spoken.join(' ').includes('Sure'));
  assert.ok(!spoken.join(' ').includes('roar'));
  assert.deepEqual(
    s.scenes.map((x) => x.order),
    [1, 2, 3, 4],
  );
});

test('plain paragraphs: one scene per paragraph, timed to the words', () => {
  const s = parsePastedScript('Bees make honey from flowers.\n\nA hive can hold thousands of bees. Each one has a job.');
  assert.equal(s.scenes.length, 2);
  assert.equal(s.scenes[0]!.narration, 'Bees make honey from flowers.');
  assert.equal(s.title, 'Bees make honey from flowers.');
  assert.ok(s.scenes.every((x) => x.durationSec >= 3));
  // No visual written: the words are the picture search.
  assert.equal(s.scenes[0]!.visualPrompt, 'Bees make honey from flowers.');
});

test('a long paragraph is split at sentence ends into several scenes', () => {
  const sentence = 'This sentence has exactly ten words in it for the test.';
  const s = parsePastedScript(Array(8).fill(sentence).join(' '));
  assert.ok(s.scenes.length >= 3);
  assert.equal(s.scenes.map((x) => x.narration).join(' '), Array(8).fill(sentence).join(' '));
});

test('splitNarration never cuts inside a sentence', () => {
  const parts = splitNarration('One two three. Four five six. Seven eight nine.', 4);
  assert.deepEqual(parts, ['One two three.', 'Four five six.', 'Seven eight nine.']);
});

test('timestamp headings and VO labels', () => {
  const s = parsePastedScript('0:00-0:05\nVO: Welcome to the ocean.\n\n0:05-0:10\nVO: Whales sing songs.');
  assert.deepEqual(
    s.scenes.map((x) => x.narration),
    ['Welcome to the ocean.', 'Whales sing songs.'],
  );
});

test('markdown is cleaned from lines', () => {
  assert.equal(plainScriptLine('## **Bold** [link](https://x.y) | cell'), 'Bold link — cell');
  assert.equal(plainScriptLine('- *Lions* roar.'), 'Lions roar.');
});

test('empty input still gives a valid script', () => {
  const s = parsePastedScript('   ');
  assert.equal(s.scenes.length, 0);
  assert.equal(s.title, 'My video');
});

test('sentenceStatesClaim matches the claim, numbers must agree', () => {
  assert.ok(sentenceStatesClaim('Lions sleep up to 20 hours a day.', 'Lions sleep up to 20 hours each day'));
  assert.ok(!sentenceStatesClaim('Lions sleep up to 12 hours a day.', 'Lions sleep up to 20 hours each day'));
  assert.ok(!sentenceStatesClaim('Cubs love to play.', 'Lions sleep up to 20 hours each day'));
});

test('removeUnbackedSentences drops only the unbacked sentences and lists them', () => {
  const scenes = [
    { order: 1, durationSec: 6, narration: 'Lions live in Africa. Lions sleep up to 20 hours a day.' },
    { order: 2, durationSec: 4, narration: 'Lions can fly over mountains.' },
    { order: 3, durationSec: 4, narration: 'Thanks for watching!' },
  ];
  const r = removeUnbackedSentences(scenes, [{ text: 'Lions sleep up to 20 hours a day' }, { text: 'Lions can fly over mountains' }]);
  assert.deepEqual(
    r.scenes.map((s) => [s.order, s.narration]),
    [
      [1, 'Lions live in Africa.'],
      [2, 'Thanks for watching!'],
    ],
  );
  assert.equal(r.changes.length, 2);
  assert.equal(r.changes[1]!.scene, 2);
  assert.match(r.changes[0]!.reason, /No source backed/);
  // Nothing unbacked: untouched.
  assert.deepEqual(removeUnbackedSentences(scenes, []).scenes, scenes);
});
