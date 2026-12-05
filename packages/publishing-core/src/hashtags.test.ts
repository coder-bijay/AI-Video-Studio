import assert from 'node:assert/strict';
import test from 'node:test';
import { autoPostMetadata, exportCaption, normalizeHashtag, RECOMMENDED_HASHTAGS, suggestHashtags, topicHashtags } from './hashtags';

test('normalizes messy model output and rejects junk', () => {
  assert.equal(normalizeHashtag('#Cat Facts!'), '#catfacts');
  assert.equal(normalizeHashtag('##NightVision'), '#nightvision');
  assert.equal(normalizeHashtag('बिरालो'), '#बिरालो');
  assert.equal(normalizeHashtag('#2026'), null);
  assert.equal(normalizeHashtag('#'), null);
  assert.equal(normalizeHashtag('x'.repeat(41)), null);
});

test('topic tags drop filler words and join the first two', () => {
  assert.deepEqual(topicHashtags('5 surprising facts about how cats see at night'), ['#catssee', '#cats', '#see', '#night']);
  assert.deepEqual(topicHashtags('hi'), []);
});

test('instagram and tiktok get 5, youtube up to 15, each with its discovery tag last', () => {
  const base = { topic: 'How cats see at night', category: 'ANIMALS_NATURE', scriptHashtags: ['#CatFacts', '#shorts', 'nightvision', '#fyp'] };
  for (const platform of ['YOUTUBE', 'INSTAGRAM', 'TIKTOK'] as const) {
    const s = suggestHashtags({ ...base, platform });
    assert.ok(s.hashtags.length <= RECOMMENDED_HASHTAGS[platform]);
    assert.equal(new Set(s.hashtags).size, s.hashtags.length, 'no duplicates');
    assert.equal(s.hashtags[0], '#catfacts', 'model tags first');
  }
  const tt = suggestHashtags({ ...base, platform: 'TIKTOK' });
  assert.equal(tt.hashtags.length, 5);
  assert.equal(tt.hashtags.at(-1), '#fyp');
  assert.ok(!tt.hashtags.includes('#shorts'), "another platform's tag is dropped");
  assert.ok(tt.alternatives.length > 0);
  assert.ok(suggestHashtags({ ...base, platform: 'YOUTUBE' }).hashtags.includes('#shorts'));
});

test('project hashtags come first; unknown categories still get broad tags', () => {
  const s = suggestHashtags({ platform: 'INSTAGRAM', topic: 'x', category: 'NOPE', projectHashtags: ['#MyChannel'] });
  assert.deepEqual(s.hashtags, ['#mychannel', '#didyouknow', '#learn', '#reels']);
});

test('export caption puts hashtags on their own line', () => {
  assert.equal(exportCaption('Cats see well.\n', ['#cats', '#fyp']), 'Cats see well.\n\n#cats #fyp');
  assert.equal(exportCaption('', ['#cats']), '#cats');
  assert.equal(exportCaption('Only text', []), 'Only text');
});

test('auto-post metadata: title capped, caption on Instagram/TikTok, description on YouTube, platform hashtags', () => {
  const input = {
    title: 'x'.repeat(130),
    description: 'Long description for YouTube.',
    caption: 'Short caption 🦁',
    topic: 'lions for kids',
    category: 'ANIMALS_NATURE',
    scriptHashtags: ['#lions', '#wildlife'],
  };
  const yt = autoPostMetadata(input, 'YOUTUBE');
  assert.equal(yt.title.length, 100);
  assert.equal(yt.description, 'Long description for YouTube.');
  assert.ok(yt.hashtags.includes('#shorts') && yt.hashtags.includes('#lions'));
  const ig = autoPostMetadata(input, 'INSTAGRAM');
  assert.equal(ig.description, 'Short caption 🦁');
  assert.ok(ig.hashtags.length <= 5 && ig.hashtags.includes('#reels'));
  assert.equal(autoPostMetadata({ ...input, title: '  ', caption: undefined }, 'TIKTOK').title, 'lions for kids');
  assert.equal(autoPostMetadata({ ...input, caption: undefined }, 'TIKTOK').description, 'Long description for YouTube.');
});
