import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeDrawtext } from './index';
import { fitFrameArgs, frameArgs, thumbnailArgs, thumbnailTime } from './thumbnail';

test('the frame comes a third of the way in, never past the end', () => {
  assert.equal(thumbnailTime(30), 9.9);
  assert.equal(thumbnailTime(1), 0.33);
  assert.equal(thumbnailTime(0), 0);
  assert.equal(thumbnailTime(Number.NaN), 0);
});

test('one 1280x720 frame with the hook text in capitals, escaped for FFmpeg', () => {
  const args = thumbnailArgs('in.mp4', 'out.jpg', "Cats' secret: 25–150 Hz! 😺", { atSec: 4 });
  assert.deepEqual(args.slice(0, 6), ['-y', '-ss', '4', '-i', 'in.mp4', '-frames:v']);
  const graph = args[args.indexOf('-filter_complex') + 1]!;
  assert.match(graph, /scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720/);
  assert.match(graph, /drawtext=.*CATS/);
  assert.doesNotMatch(graph, /😺/, 'emoji are stripped (drawtext has no colour emoji)');
  assert.ok(graph.includes(`text='${escapeDrawtext("CATS' SECRET: 25–150 HZ!")}'`) || graph.includes(escapeDrawtext("CATS'")), graph);
  assert.equal(args.at(-1), 'out.jpg');
});

test('text drawtext cannot shape (Devanagari) and empty text give a picture-only thumbnail', () => {
  for (const text of ['बिरालो किन घुर्घुराउँछ?', '   ']) {
    const graph = thumbnailArgs('in.mp4', 'out.jpg', text, { atSec: 1 })[8]!;
    assert.doesNotMatch(graph, /drawtext/, text);
    assert.match(graph, /overlay/);
  }
});

test('first-frame fit: scale up then centre-crop to the exact size; frame grab: one still, never before 0', () => {
  assert.deepEqual(fitFrameArgs('in.png', 'out.png', 720, 1280).slice(5, 7), ['-vf', 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280']);
  const f = frameArgs('clip.mp4', 'f.png', -1);
  assert.equal(f[f.indexOf('-ss') + 1], '0');
  assert.ok(f.includes('-frames:v'));
});
