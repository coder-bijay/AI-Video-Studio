import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVtt,
  chunkCaption,
  escapeDrawtext,
  ffmpegSceneArgs,
  fitText,
  fontFor,
  getTemplate,
  normalizeTransition,
  sceneEdges,
  TEMPLATES,
  validateOutput,
  validateVtt,
} from './index';

test('vtt cues are sequential and validate', () => {
  const vtt = buildVtt([
    { durationSec: 2.5, narration: 'Hi' },
    { durationSec: 3, narration: 'There' },
  ]);
  assert.match(vtt, /00:00:02\.500 --> 00:00:05\.500/);
  assert.deepEqual(validateVtt(vtt, 5.5), []);
  assert.equal(validateVtt(vtt, 3).length, 1);
});

test('output validation catches wrong dimensions and missing audio', () => {
  const issues = validateOutput({ durationSec: 60, width: 1920, height: 1080, fps: 30, videoCodec: 'h264', hasAudio: false });
  assert.deepEqual(issues.map((i) => i.check).sort(), ['audio', 'dimensions']);
});

test('drawtext escaping neutralises quotes, colons, backslashes and newlines; % stays literal', () => {
  assert.equal(escapeDrawtext("it's 5:00"), 'it\u2019s 5\\:00');
  assert.equal(escapeDrawtext('100% a\\b\nc'), '100% a/b c');
  // No emoji glyphs in the fonts: they are dropped instead of drawn as boxes.
  assert.equal(escapeDrawtext('Cubs drink milk 🍼'), 'Cubs drink milk');
  assert.equal(escapeDrawtext('The mane 🦁 is big ❤️'), 'The mane is big');
});

test('every drawtext disables % expansion', () => {
  const args = ffmpegSceneArgs({ order: 1, durationSec: 3, onScreenText: '100% cats', lowerThird: { title: 'T', subtitle: 'S' } }, '/o.mp4').join(' ');
  const drawtexts = args.match(/drawtext=/g)!.length;
  assert.equal(drawtexts, 3);
  assert.equal(args.match(/expansion=none:text=/g)!.length, drawtexts);
});

test('scene args choose image, video or colour input', () => {
  assert.ok(ffmpegSceneArgs({ order: 1, durationSec: 3, imagePath: '/a.png' }, '/o.mp4').join(' ').includes('zoompan'));
  assert.ok(ffmpegSceneArgs({ order: 1, durationSec: 3 }, '/o.mp4').join(' ').includes('color=c='));
});

test('captions are chunked on words and stay inside their scene', () => {
  assert.deepEqual(chunkCaption('one two three four five six', 10), ['one two', 'three four', 'five six']);
  assert.deepEqual(chunkCaption('supercalifragilistic word', 8), ['supercalifragilistic', 'word'], 'long words are not cut');
  const vtt = buildVtt(
    [
      { durationSec: 4, narration: 'Cats purr when they are content, and also to soothe themselves when hurt.' },
      { durationSec: 2, narration: 'Short.' },
    ],
    { maxChars: 30 },
  );
  const cues = [...vtt.matchAll(/(\S+) --> (\S+)\n(.+)/g)].map((m) => [m[1], m[2], m[3]]);
  assert.equal(cues.length, 4);
  assert.ok(cues.every(([, , t]) => t!.length <= 30));
  assert.equal(cues[2]![1], '00:00:04.000', 'the last cue of a scene ends exactly at the scene end');
  assert.deepEqual(cues[3]!.slice(0, 2), ['00:00:04.000', '00:00:06.000']);
  assert.deepEqual(validateVtt(vtt, 6), []);
});

test('long on-screen text wraps to two lines and shrinks to fit; short text keeps its size', () => {
  assert.deepEqual(fitText('Why do cats purr?', 64, 900), { lines: ['Why do cats purr?'], fontSize: 64 });
  const long = fitText("It's 25–150 Hz: 100% vibration, which is a surprisingly long sentence for a phone screen", 64, 900);
  assert.equal(long.lines.length, 2);
  assert.ok(long.fontSize < 64 && long.fontSize >= 28);
  assert.ok(Math.max(...long.lines.map((l) => l.length)) * long.fontSize * 0.55 <= 900);
  assert.equal(long.lines.join(' '), "It's 25–150 Hz: 100% vibration, which is a surprisingly long sentence for a phone screen", 'nothing dropped');
});

test('fonts are chosen per script', () => {
  const fonts = { latin: '/latin.ttf', devanagari: '/deva.ttf' };
  assert.equal(fontFor('Why do cats purr?', fonts), '/latin.ttf');
  assert.equal(fontFor('बिरालो किन घुर्घुराउँछ?', fonts), '/deva.ttf');
  assert.equal(fontFor('anything', '/one.ttf'), '/one.ttf');
  assert.equal(fontFor('anything', undefined), undefined);
  const args = ffmpegSceneArgs({ order: 1, durationSec: 3, onScreenText: 'नमस्ते', lowerThird: { title: 'Cat Facts' } }, '/o.mp4', undefined, fonts).join(' ');
  assert.match(args, /fontfile='\/deva\.ttf':expansion=none:text='नमस्ते'/);
  assert.match(args, /fontfile='\/latin\.ttf':expansion=none:text='Cat Facts'/);
});

test('script transitions map onto cut or fade; unknown ones use the template default', () => {
  assert.equal(normalizeTransition('quick cut', TEMPLATES.clean), 'cut');
  assert.equal(normalizeTransition('Crossfade', TEMPLATES.bold), 'fade');
  assert.equal(normalizeTransition('dissolve to black', TEMPLATES.bold), 'fade');
  assert.equal(normalizeTransition(undefined, TEMPLATES.clean), 'fade');
  assert.equal(normalizeTransition('zoom whoosh', TEMPLATES.bold), 'cut');
  assert.equal(getTemplate('nope').id, 'clean');
});

test('fades dip both sides of a fade transition, never the first frame, never over a third of a scene', () => {
  const t = getTemplate('kids'); // 0.3 s
  const edges = sceneEdges(
    [
      { durationSec: 3, transition: 'crossfade' },
      { durationSec: 0.6, transition: 'cut' },
      { durationSec: 3, transition: null },
    ],
    t,
  );
  assert.deepEqual(edges, [
    { fadeIn: 0, fadeOut: 0.3 },
    { fadeIn: 0.2, fadeOut: 0 },
    { fadeIn: 0, fadeOut: 0.3 },
  ]);
  assert.ok(
    sceneEdges([{ durationSec: 3, transition: 'fade' }], getTemplate('bold')).every((e) => e.fadeIn === 0 && e.fadeOut === 0),
    'bold has no fade time',
  );
  const args = ffmpegSceneArgs({ order: 1, durationSec: 3 }, '/o.mp4', undefined, undefined, t, { fadeIn: 0.2, fadeOut: 0.3 }).join(' ');
  assert.match(args, /fade=t=in:st=0:d=0\.2/);
  assert.match(args, /fade=t=out:st=2\.7:d=0\.3/);
  assert.match(args, /afade=t=out:st=2\.7:d=0\.3/);
});
