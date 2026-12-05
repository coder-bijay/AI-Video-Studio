/** Scripts say facts in their own words: copied source wording is found anywhere the video shows or posts text. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passageHashes } from '@avs/research-core';
import type { StructuredScript } from '@avs/shared-types';
import { copiedFromSources, CopiedWordingError, ORIGINALITY_RULES, rewriteRule, storedPassages } from './originality';

const SOURCE = 'Owls are birds from the order Strigiformes, which includes over 200 species of mostly solitary and nocturnal birds of prey.';
const script = (narration: string, caption = 'Night hunters!'): StructuredScript => ({
  title: 'Owls',
  hook: 'Who is awake at night?',
  intro: '',
  keyPoints: [],
  scenes: [{ order: 1, durationSec: 5, narration, mode: 'TEMPLATE_MOTION', claimIds: [] }],
  cta: '',
  ending: '',
  metadata: { description: 'About owls', caption, hashtags: [], thumbnailText: 'OWLS' },
});

test('copied wording is found in narration and in the post caption; own wording passes', () => {
  const h = new Set(passageHashes(SOURCE));
  assert.equal(copiedFromSources(script('There are more than 200 kinds of owl, and most of them hunt alone after dark.'), h).length, 0);
  assert.equal(copiedFromSources(script('Owls are birds from the order Strigiformes, which includes over 200 species of birds.'), h).length, 1);
  assert.equal(copiedFromSources(script('Hello', 'Over 200 species of mostly solitary and nocturnal birds of prey exist'), h).length, 1);
  assert.deepEqual(copiedFromSources(script(SOURCE), new Set()), [], 'fiction or no stored sources: nothing to compare');
});

test('the rewrite names the copied passages; the final error tells the owner what to do', () => {
  assert.match(rewriteRule(['owls are birds from the order strigiformes which includes over']), /completely different words: "owls are birds/);
  assert.match(new CopiedWordingError(['a b c']).message, /in your own words/);
  assert.ok(ORIGINALITY_RULES.some((r) => /YouTube, TikTok, Instagram/.test(r)));
});

test('stored fingerprints are read safely from source metadata', () => {
  assert.deepEqual(storedPassages({ query: 'owls', passages: ['ab12'] }), ['ab12']);
  assert.deepEqual(storedPassages({ query: 'owls' }), []);
  assert.deepEqual(storedPassages(null), []);
});
