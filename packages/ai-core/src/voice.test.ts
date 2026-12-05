import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPronunciation, DEFAULT_VOICE_ID, narrationKey, PACE_MAX, PACE_MIN, resolveVoiceSettings } from './voice';

test('falls back to the default voice when nothing is configured', () => {
  const v = resolveVoiceSettings({ projectSettings: {} });
  assert.deepEqual(v, { voiceId: DEFAULT_VOICE_ID, source: 'default', pace: 1, pronunciation: {} });
});

test('reads the legacy bare voiceId project setting', () => {
  assert.equal(resolveVoiceSettings({ projectSettings: { voiceId: 'legacy' } }).voiceId, 'legacy');
});

test('precedence: item > rule override > project > default', () => {
  const projectSettings = { voice: { voiceId: 'project', pace: 0.9, pronunciation: { GIF: 'jif', ABS: 'A B S' } } };
  const overrides = [
    { ruleSetId: 'b', version: 1, override: { voiceId: 'override-b' } },
    { ruleSetId: 'a', version: 2, override: { voiceId: 'override-a2' } },
    { ruleSetId: 'a', version: 1, override: { tone: 'calm' } },
  ];
  assert.equal(resolveVoiceSettings({ projectSettings }).source, 'project');

  const o = resolveVoiceSettings({ projectSettings, overrides });
  assert.equal(o.voiceId, 'override-b', 'overrides apply in (ruleSetId, version) order, last wins');
  assert.equal(o.source, 'override');

  const i = resolveVoiceSettings({ projectSettings, overrides, item: { voiceId: 'item', pronunciation: { GIF: 'gif' } } });
  assert.equal(i.voiceId, 'item');
  assert.equal(i.source, 'item');
  assert.equal(i.pace, 0.9, 'item without pace inherits the project pace');
  assert.deepEqual(i.pronunciation, { GIF: 'gif', ABS: 'A B S' }, 'item entries win, project entries are kept');
});

test('an item with only pace or pronunciation still inherits the voice', () => {
  const v = resolveVoiceSettings({ projectSettings: { voice: { voiceId: 'p' } }, item: { pace: 1.1 } });
  assert.equal(v.voiceId, 'p');
  assert.equal(v.source, 'project');
  assert.equal(v.pace, 1.1);
});

test('pace is clamped to the provider range and junk values are ignored', () => {
  assert.equal(resolveVoiceSettings({ projectSettings: { voice: { pace: 5 } } }).pace, PACE_MAX);
  assert.equal(resolveVoiceSettings({ projectSettings: { voice: { pace: 0.1 } } }).pace, PACE_MIN);
  assert.equal(resolveVoiceSettings({ projectSettings: { voice: { pace: 'fast', voiceId: 42, pronunciation: [1] } } }).pace, 1);
  assert.deepEqual(resolveVoiceSettings({ projectSettings: { voice: { pronunciation: { a: 1, ' ': 'x' } } } }).pronunciation, {});
});

test('applyPronunciation replaces whole words case-insensitively', () => {
  const map = { GIF: 'jif', 'Yamaha R15': 'Yamaha R fifteen', R: 'are' };
  assert.equal(applyPronunciation('A gif of the Yamaha R15. GIFs?', map), 'A jif of the Yamaha R fifteen. GIFs?');
  assert.equal(applyPronunciation('R and r but not Rx', map), 'are and are but not Rx');
});

test('applyPronunciation is single-pass (replacements are not re-replaced)', () => {
  assert.equal(applyPronunciation('cat dog', { cat: 'dog', dog: 'cat' }), 'dog cat');
});

test('applyPronunciation respects Devanagari word boundaries', () => {
  // "किमी" should match alone, not inside "किमीटर" (combining marks count as part of the word).
  const map = { किमी: 'किलोमिटर' };
  assert.equal(applyPronunciation('५ किमी टाढा', map), '५ किलोमिटर टाढा');
  assert.equal(applyPronunciation('किमीटर', map), 'किमीटर');
});

test('applyPronunciation escapes regex characters in keys', () => {
  assert.equal(applyPronunciation('C++ and C', { 'C++': 'C plus plus' }), 'C plus plus and C');
  assert.equal(applyPronunciation('anything', {}), 'anything');
});

test('narration reuse key changes with voice model, voice, pace and spoken text', () => {
  const a = narrationKey('eleven_v4', 'en', { voiceId: 'v', pace: 1 }, 'hi');
  assert.notEqual(a, narrationKey('eleven_v4', 'en', { voiceId: 'v', pace: 1.1 }, 'hi'));
  assert.notEqual(a, narrationKey('eleven_v4', 'en', { voiceId: 'w', pace: 1 }, 'hi'));
  assert.notEqual(a, narrationKey('eleven_v4', 'ne', { voiceId: 'v', pace: 1 }, 'hi'));
  assert.notEqual(a, narrationKey('eleven_v3', 'en', { voiceId: 'v', pace: 1 }, 'hi'));
  assert.equal(a, narrationKey('eleven_v4', 'en', { voiceId: 'v', pace: 1 }, 'hi'));
});
