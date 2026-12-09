/**
 * Phase 9 — renders every template with real FFmpeg and checks the result. Runs only when
 * FFMPEG_TEST_BIN (a directory holding ffmpeg and ffprobe) is set; CI installs FFmpeg for it.
 * FFMPEG_TEST_WORKDIR picks the scratch directory (it must be visible to that ffmpeg);
 * FFMPEG_TEST_FONT_FILE optionally forces one drawtext font (as FONT_FILE does in the worker).
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildVtt, makeThumbnail, probe, renderScenes, TEMPLATE_IDS, THUMBNAIL, validateOutput, validateVtt, type SceneRenderInput } from './index';

const run = promisify(execFile);
const bin = process.env.FFMPEG_TEST_BIN;
const ffmpeg = bin ? join(bin, 'ffmpeg') : 'ffmpeg';
const ffprobe = bin ? join(bin, 'ffprobe') : 'ffprobe';
const output = { width: 540, height: 960, fps: 30, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', targetDurationSec: 7.5 };

describe('FFmpeg templates', { skip: bin ? false : 'FFMPEG_TEST_BIN not set' }, () => {
  let dir: string;
  let image: string;
  let tone: string;

  before(async () => {
    dir = await mkdtemp(join(process.env.FFMPEG_TEST_WORKDIR ?? tmpdir(), 'tpl-'));
    image = join(dir, 'still.png');
    tone = join(dir, 'tone.mp3');
    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc2=s=800x600:d=1', '-frames:v', '1', image]);
    await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', '-c:a', 'libmp3lame', tone]);
  });
  after(async () => {
    if (dir && !process.env.FFMPEG_TEST_KEEP) await rm(dir, { recursive: true, force: true });
  });

  for (const template of TEMPLATE_IDS) {
    test(`${template}: motion + lower third, still image, audio scene, transitions and burned captions`, async () => {
      const work = await mkdtemp(join(dir, `${template}-`));
      const scenes: SceneRenderInput[] = [
        {
          order: 1,
          durationSec: 3,
          onScreenText: 'Why do cats purr?',
          lowerThird: { title: 'Cat Facts', subtitle: 'बिरालो किन घुर्घुराउँछ?' },
          transition: 'crossfade',
        },
        {
          order: 2,
          durationSec: 2.5,
          imagePath: image,
          onScreenText: "It's 25–150 Hz: 100% vibration, which is a surprisingly long sentence for a phone screen",
          transition: 'hard cut',
        },
        { order: 3, durationSec: 2, audioPath: tone, onScreenText: null, transition: 'dissolve' },
      ];
      const vtt = buildVtt(
        scenes.map((s) => ({ durationSec: s.durationSec, narration: 'Cats purr when they are content, and also to soothe themselves when hurt.' })),
      );
      const vttPath = join(work, 'subs.vtt');
      await writeFile(vttPath, vtt);

      const out = await renderScenes(scenes, work, {
        ffmpeg,
        output,
        template,
        subtitlesPath: vttPath,
        fontFile: process.env.FFMPEG_TEST_FONT_FILE,
      });
      const info = await probe(out, ffprobe);
      assert.deepEqual(validateOutput(info, output, 0.25), [], JSON.stringify(info));
      assert.ok(Math.abs(info.durationSec - 7.5) < 0.15, `fades keep the exact duration (${info.durationSec}s)`);
      assert.deepEqual(validateVtt(vtt, info.durationSec), []);
      await run(ffmpeg, ['-y', '-ss', '1.2', '-i', out, '-frames:v', '1', join(work, 'frame-1.2s.png')]);

      // Auto thumbnail from the same render: a 1280×720 JPEG under YouTube's 2 MB limit.
      const thumb = await makeThumbnail(out, join(work, 'thumb.jpg'), 'Why do cats purr? The surprising answer', {
        atSec: 2.5,
        ffmpeg,
        fontFile: process.env.FFMPEG_TEST_FONT_FILE,
      });
      const t = await probe(thumb, ffprobe).catch(() => null);
      const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=width,height,codec_name', '-of', 'json', thumb]);
      const stream = (JSON.parse(stdout) as { streams: { width: number; height: number; codec_name: string }[] }).streams[0]!;
      assert.deepEqual([stream.width, stream.height, stream.codec_name], [THUMBNAIL.width, THUMBNAIL.height, 'mjpeg'], JSON.stringify(t));
      const { size } = await stat(thumb);
      assert.ok(size > 10_000 && size < 2 * 1024 * 1024, `thumbnail size ${size}`);
    });
  }
  test('the same scenes render square and landscape, each a valid file of its own size', async () => {
    const scenes: SceneRenderInput[] = [
      { order: 1, durationSec: 2, onScreenText: 'One video, three frames', lowerThird: { title: 'Formats', subtitle: 'Square and landscape' } },
      { order: 2, durationSec: 2, imagePath: image, audioPath: tone, onScreenText: 'A long line of on-screen text that must still fit inside a short frame' },
    ];
    const vtt = buildVtt(scenes.map((s) => ({ durationSec: s.durationSec, narration: 'The same words in every frame.' })));
    for (const size of [
      { width: 540, height: 540 },
      { width: 960, height: 540 },
    ]) {
      const work = await mkdtemp(join(dir, `format-${size.width}x${size.height}-`));
      const vttPath = join(work, 'subs.vtt');
      await writeFile(vttPath, vtt);
      const fOutput = { ...output, ...size, targetDurationSec: 4 };
      const out = await renderScenes(scenes, work, {
        ffmpeg,
        output: fOutput,
        template: 'clean',
        subtitlesPath: vttPath,
        fontFile: process.env.FFMPEG_TEST_FONT_FILE,
      });
      const info = await probe(out, ffprobe);
      assert.deepEqual(validateOutput(info, fOutput, 0.25), [], JSON.stringify(info));
      assert.deepEqual([info.width, info.height], [size.width, size.height]);
    }
  });
  for (const mark of [{ kind: 'text', text: '@LittleExplorers' }, { kind: 'logo' }, { kind: 'logo + captions' }] as const) {
    test(`watermark (${mark.kind}) sits in the bottom corner and keeps the video valid`, async () => {
      const work = await mkdtemp(join(dir, `mark-${mark.kind.replace(/\W+/g, '-')}-`));
      const logo = join(work, 'logo.png');
      // A solid red square: easy to find in the corner of the frame.
      await run(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=200x200:d=1', '-frames:v', '1', logo]);
      const scenes: SceneRenderInput[] = [{ order: 1, durationSec: 2, onScreenText: 'Parrots', audioPath: tone }];
      let subtitlesPath: string | undefined;
      if (mark.kind === 'logo + captions') {
        subtitlesPath = join(work, 'subs.vtt');
        await writeFile(subtitlesPath, buildVtt([{ durationSec: 2, narration: 'Hello little explorers' }]));
      }
      const out = await renderScenes(scenes, work, {
        ffmpeg,
        output,
        template: 'kids',
        subtitlesPath,
        watermark: mark.kind === 'text' ? { text: mark.text, corner: 'bottom-right' } : { logoPath: logo, corner: 'bottom-left' },
      });
      const info = await probe(out, ffprobe);
      assert.deepEqual(validateOutput(info, { ...output, targetDurationSec: 2 }, 0.25), [], JSON.stringify(info));
      assert.ok(info.hasAudio !== false, 'narration is kept');
      if (mark.kind !== 'text') {
        // Average colour of the bottom-left logo area: reddish, while the top-left stays the background.
        const px = async (y: string) => {
          const { stdout } = await run(
            ffmpeg,
            ['-v', 'error', '-ss', '1', '-i', out, '-frames:v', '1', '-vf', `crop=60:60:30:${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
            { encoding: 'buffer' },
          );
          return [...(stdout as unknown as Buffer)];
        };
        const [r, g, b] = await px('ih-120');
        const [r0] = await px('100');
        assert.ok(r! > 150 && g! < 120 && b! < 120, `logo in the bottom-left corner (rgb ${r},${g},${b})`);
        assert.ok(Math.abs(r! - r0!) > 30, 'and not everywhere');
      }
      await run(ffmpeg, ['-y', '-ss', '1', '-i', out, '-frames:v', '1', join(work, 'frame.png')]);
    });
  }
});
