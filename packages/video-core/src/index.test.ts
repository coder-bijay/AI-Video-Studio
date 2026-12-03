import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVtt, escapeDrawtext, ffmpegSceneArgs, validateOutput, validateVtt } from './index';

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

test('drawtext escaping neutralises quotes and colons', () => {
  assert.equal(escapeDrawtext("it's 5:00"), 'it\u2019s 5\\:00');
});

test('scene args choose image, video or colour input', () => {
  assert.ok(ffmpegSceneArgs({ order: 1, durationSec: 3, imagePath: '/a.png' }, '/o.mp4').join(' ').includes('zoompan'));
  assert.ok(ffmpegSceneArgs({ order: 1, durationSec: 3 }, '/o.mp4').join(' ').includes('color=c='));
});
