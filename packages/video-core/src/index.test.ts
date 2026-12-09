import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_OUTPUT } from '@avs/shared-types';
import {
  assColor,
  buildVtt,
  captionsAss,
  chunkCaption,
  escapeDrawtext,
  ffmpegSceneArgs,
  fitText,
  fontFor,
  getTemplate,
  needsShaping,
  normalizeTransition,
  sceneEdges,
  sceneTextAss,
  stripEmoji,
  TEMPLATES,
  textScale,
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

test('fonts are chosen per script; FONT_FILE overrides all of them', () => {
  assert.equal(fontFor('Why do cats purr?'), "font='Noto Sans':");
  assert.equal(fontFor('Почему кошки мурлычут?'), "font='Noto Sans':");
  assert.equal(fontFor('बिरालो किन घुर्घुराउँछ?'), "font='Noto Sans Devanagari':");
  assert.equal(fontFor('لماذا تخرخر القطط؟'), "font='Noto Sans Arabic':");
  assert.equal(fontFor('বিড়াল'), "font='Noto Sans Bengali':");
  assert.equal(fontFor('猫はなぜゴロゴロ鳴くの？'), "font='Noto Sans CJK JP':");
  assert.equal(fontFor('猫为什么呼噜'), "font='Noto Sans CJK SC':");
  assert.equal(fontFor('고양이'), "font='Noto Sans CJK KR':");
  assert.equal(fontFor('anything', '/one.ttf'), "fontfile='/one.ttf':");
  const args = ffmpegSceneArgs({ order: 1, durationSec: 3, onScreenText: 'नमस्ते', lowerThird: { title: 'Cat Facts' } }, '/o.mp4').join(' ');
  assert.match(args, /font='Noto Sans Devanagari':expansion=none:text='नमस्ते'/);
  assert.match(args, /font='Noto Sans':expansion=none:text='Cat Facts'/);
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

test('complex scripts are detected for shaped (libass) text; simple ones keep drawtext', () => {
  assert.equal(needsShaping('नमस्ते साथीहरू'), true);
  assert.equal(needsShaping('হ্যালো'), true);
  assert.equal(needsShaping('مرحبا'), true);
  assert.equal(needsShaping('வணக்கம்'), true);
  assert.equal(needsShaping('Hello, Привет, Γεια'), false);
  assert.equal(needsShaping('ライオン'), false);
});

test('emoji are dropped but joiners inside words are kept', () => {
  assert.equal(stripEmoji('হ্যালো 🦁'), 'হ্যালো');
  assert.equal(stripEmoji('family 👨‍👩‍👧 time'), 'family time');
  assert.ok(stripEmoji('ক্‍ষ').includes('‍'));
});

test('ASS colours: names, hex and alpha map to &HAABBGGRR', () => {
  assert.equal(assColor('white'), '&H00FFFFFF');
  assert.equal(assColor('black@0.6'), '&H66000000');
  assert.equal(assColor('0x1E3A8A@0.9'), '&H198A3A1E');
  assert.equal(assColor('0xFDE68A'), '&H008AE6FD');
});

test('scene text in a complex script is drawn by libass with shaping, not drawtext', () => {
  const scene = { order: 1, durationSec: 4, onScreenText: 'सिंहहरू {ठूला}', lowerThird: { title: 'जंगलको राजा', subtitle: 'Lions' } };
  const ass = sceneTextAss(scene, DEFAULT_OUTPUT, TEMPLATES.kids);
  assert.match(ass, /PlayResX: 1080\nPlayResY: 1920/);
  assert.match(ass, /Style: Text,Noto Sans,120,&H00FFFFFF,&H00FFFFFF,&H198A3A1E,&H198A3A1E,-1,0,0,0,100,100,0,0,3,20,/);
  assert.match(ass, /\{\\an8\\pos\(540,519\)\\fnNoto Sans Devanagari\\fs120\}सिंहहरू ठूला/);
  assert.match(ass, /Dialogue: 1,0:00:00\.30,0:00:03\.80,Lower,.*\\fad\(500,500\)\\fnNoto Sans Devanagari.*जंगलको राजा/);
  const args = ffmpegSceneArgs(scene, '/o.mp4', undefined, undefined, TEMPLATES.kids, undefined, '/w/scene-001.ass').join(' ');
  assert.match(args, /ass=\/w\/scene-001\.ass:shaping=complex/);
  assert.doesNotMatch(args, /drawtext/);
  assert.match(args, /drawbox/);
});

test('a long headline wraps to three lines and stays bigger than the captions', () => {
  const long = "It's 25-150 Hz: 100% vibration, which is a surprisingly long sentence for a phone screen";
  const two = fitText(long, 84, 1080 * 0.86);
  const three = fitText(long, 84, 1080 * 0.86, 3);
  assert.equal(three.lines.length, 3);
  assert.ok(three.fontSize > two.fontSize);
  assert.ok(three.fontSize > ((10 / 288) * 1920) / 1.36, 'still above the caption size');
});

test('captions are about half the headline size in every template (they support it, never compete)', () => {
  for (const t of Object.values(TEMPLATES)) {
    const captionPx = ((t.captions.fontSize / 288) * 1920) / 1.36; // libass line height → em, on a 1920-tall frame
    const headlinePx = t.text.fontSize; // design px on a 1080-wide frame
    assert.ok(captionPx < headlinePx * 0.65, `${t.id}: caption ${captionPx.toFixed(0)} vs headline ${headlinePx}`);
  }
});

test('captions become an ASS script with the template style and each cue in its script font', () => {
  const vtt = buildVtt([
    { durationSec: 3, narration: 'Hi friends!' },
    { durationSec: 2, narration: 'नमस्ते साथीहरू' },
  ]);
  const ass = captionsAss(vtt, TEMPLATES.kids);
  assert.match(ass, /Style: Caption,Noto Sans,10,&H00FFFFFF,&H00FFFFFF,&H00803A1E,&H00803A1E,0,0,0,0,100,100,0,0,3,2,0,2,10,10,56,1/);
  assert.match(ass, /Dialogue: 0,0:00:00\.00,0:00:03\.00,Caption,,0,0,0,,\{\\fnNoto Sans\}Hi friends!/);
  assert.match(ass, /Dialogue: 0,0:00:03\.00,0:00:05\.00,Caption,,0,0,0,,\{\\fnNoto Sans Devanagari\}नमस्ते साथीहरू/);
});

test('watermark: text in the chosen bottom corner, logo as a 70 % overlay, captions in the same pass', async () => {
  const { watermarkAss, finishArgs } = await import('./index');
  const o = { width: 1080, height: 1920, fps: 30, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', targetDurationSec: 30 };
  const right = watermarkAss('  @Little   Explorers ', 'bottom-right', o);
  assert.match(right, /Style: Mark,Noto Sans,46,&H4DFFFFFF/);
  assert.match(right, /,3,43,43,43,1$/m, 'alignment 3 = bottom right, margins 4 % of the width');
  assert.match(right, /Mark,,0,0,0,,\{\\fnNoto Sans\}@Little Explorers$/m, 'spaces tidied');
  assert.match(watermarkAss('नमस्ते', 'bottom-left', o), /,1,43,43,43,1$/m);
  assert.match(watermarkAss('नमस्ते', 'bottom-left', o), /\\fnNoto Sans Devanagari/);
  assert.equal(watermarkAss('x'.repeat(80), 'bottom-left', o).match(/x+$/m)![0].length, 40, 'at most 40 characters');

  const both = finishArgs('/j.mp4', '/o.mp4', o, { captionsAss: '/c.ass', markAss: '/m.ass' }).join(' ');
  assert.match(both, /-vf ass=\/c\.ass:shaping=complex,ass=\/m\.ass:shaping=complex -c:a copy/);
  const logo = finishArgs('/j.mp4', '/o.mp4', o, { captionsAss: '/c.ass', logoPath: '/logo.png', corner: 'bottom-left' }).join(' ');
  assert.match(
    logo,
    /-i \/logo\.png -filter_complex \[1:v\]scale=173:-1,format=rgba,colorchannelmixer=aa=0\.7\[logo\];\[0:v\]ass=\/c\.ass:shaping=complex\[base\];\[base\]\[logo\]overlay=43:H-h-43/,
  );
  assert.match(logo, /-map \[v\] -map 0:a\?/);
  assert.match(finishArgs('/j.mp4', '/o.mp4', o, { logoPath: '/l.png' }).join(' '), /\[0:v\]null\[base\].*overlay=W-w-43:H-h-43/, 'bottom right by default');
});

test('captions keep pace with the voice: spread over the spoken part, the last line held briefly', () => {
  const vtt = buildVtt([
    { durationSec: 13.5, narration: 'Parrots live in warm places like tropical forests.', spokenSec: 3.4 },
    { durationSec: 4, narration: 'They eat fruit.', spokenSec: 1.2 },
  ]);
  const times = [...vtt.matchAll(/(\d\d:\d\d:\d\d\.\d{3}) --> (\d\d:\d\d:\d\d\.\d{3})/g)].map((m) => [m[1], m[2]]);
  const scene1 = times.filter(([start]) => start! < '00:00:13.500');
  assert.ok(scene1.length >= 2, 'the long sentence is split into lines');
  assert.equal(scene1.at(-1)![1], '00:00:03.800', 'words end at 3.4 s, last line held 0.4 s, not stretched to 13.5 s');
  assert.deepEqual(times.at(-1), ['00:00:13.500', '00:00:15.100'], 'the next scene starts at its own boundary');
  const old = buildVtt([{ durationSec: 4, narration: 'They eat fruit.' }]);
  assert.match(old, /00:00:00\.000 --> 00:00:04\.000/, 'unknown voice length: the whole scene');
});

test('photo scenes become moving shots: the script hint picks the move, else it changes scene by scene', async () => {
  const { photoMotion, PHOTO_MOTIONS } = await import('./index');
  assert.equal(photoMotion(1, 'Slow pan left across the rainforest'), 'pan-left');
  assert.equal(photoMotion(1, 'camera zooms out to reveal the whole flock'), 'zoom-out');
  assert.equal(photoMotion(1, 'tilt up to the treetops'), 'pan-up');
  assert.equal(photoMotion(1, 'gentle push in on the beak'), 'zoom-in');
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7].map((o) => photoMotion(o, 'calm, warm light')),
    [...PHOTO_MOTIONS, PHOTO_MOTIONS[0]],
    'no hint: a different move each scene',
  );
});

test('each move is an eased zoompan on the upscaled photo', async () => {
  const { motionFilter, ffmpegSceneArgs } = await import('./index');
  const o = { width: 1080, height: 1920, fps: 30 };
  assert.match(motionFilter('zoom-in', 90, o), /^zoompan=z='1\+0\.18\*\(min\(on\/89,1\)/);
  assert.match(motionFilter('pan-left', 90, o), /z='1\.15':x='\(iw-iw\/zoom\)\*\(1-/);
  assert.match(motionFilter('pan-down', 90, o), /y='\(ih-ih\/zoom\)\*\(min/);
  const args = ffmpegSceneArgs({ order: 2, durationSec: 3, imagePath: 'p.png' }, 'o.mp4').join(' ');
  assert.match(args, /x='\(iw-iw\/zoom\)\*\(min/, 'scene 2 without a move pans right');
});

test('text scales with the short side, so square and landscape frames keep the vertical size', () => {
  assert.equal(textScale({ width: 1080, height: 1920 }), 1);
  assert.equal(textScale({ width: 1080, height: 1080 }), 1);
  assert.equal(textScale({ width: 1920, height: 1080 }), 1, 'not 1.78: landscape text would overflow the frame height');
  assert.equal(textScale({ width: 720, height: 1280 }), 720 / 1080);
});
