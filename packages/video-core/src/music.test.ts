import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MUSIC_MOODS, musicMoodFor, musicWanted } from '@avs/shared-types';
import { MOOD_SOUNDS, musicExpression, musicMixArgs } from './music';

test('musicMoodFor reads the brief, else the fallback', () => {
  assert.equal(musicMoodFor('gentle ukulele'), 'gentle');
  assert.equal(musicMoodFor('happy, playful'), 'cheerful');
  assert.equal(musicMoodFor('epic cinematic orchestra'), 'epic');
  assert.equal(musicMoodFor('spooky and mysterious'), 'mysterious');
  assert.equal(musicMoodFor('', 'cheerful'), 'cheerful');
  assert.equal(musicMoodFor(undefined), 'calm');
});

test('musicWanted: only a clear "no music" turns it off', () => {
  for (const t of ['none', 'No', 'off', 'no background music', 'without music', 'silent.']) assert.equal(musicWanted(t), false, t);
  for (const t of ['', undefined, 'gentle piano, no drums', 'upbeat']) assert.equal(musicWanted(t), true, String(t));
});

test('every mood has a sound and a balanced expression', () => {
  for (const m of MUSIC_MOODS) {
    assert.ok(MOOD_SOUNDS[m].chords.length >= 3);
    const e = musicExpression(m);
    assert.equal((e.match(/\(/g) ?? []).length, (e.match(/\)/g) ?? []).length, m);
    assert.ok(!e.includes("'"), 'no quote breaks the filter graph');
  }
});

test('mix: generated track ducks under the voice, voice kept at full level, video copied', () => {
  const a = musicMixArgs('in.mp4', 'out.mp4', { mood: 'cheerful' }, 30);
  const graph = a[a.indexOf('-filter_complex') + 1]!;
  assert.ok(a.includes('lavfi'));
  assert.match(graph, /sidechaincompress/);
  assert.match(graph, /pan=stereo\|c0=c0\|c1=c0/);
  assert.match(graph, /afade=t=out:st=27\.50/);
  assert.match(graph, /volume=0\.200/);
  assert.deepEqual(a.slice(a.indexOf('-c:v'), a.indexOf('-c:v') + 2), ['-c:v', 'copy']);
});

test('mix: an own track loops, plays as it is, volume clamped', () => {
  const a = musicMixArgs('in.mp4', 'out.mp4', { path: '/w/track', volume: 9 }, 20);
  const graph = a[a.indexOf('-filter_complex') + 1]!;
  assert.deepEqual(a.slice(a.indexOf('-stream_loop'), a.indexOf('-stream_loop') + 4), ['-stream_loop', '-1', '-i', '/w/track']);
  assert.doesNotMatch(graph, /lowpass/);
  assert.match(graph, /volume=0\.500/);
});
