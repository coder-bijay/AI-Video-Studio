import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ffmpeg, probe } from '../render/ffmpeg.js';
import { cutShort, sceneRange } from './shorts.js';

describe('sceneRange', () => {
  const scenes = [
    { startSec: 0, durationSec: 10 },
    { startSec: 9.5, durationSec: 10 },
    { startSec: 19, durationSec: 10 },
  ];
  it('takes whole scenes and stops where the next one begins to show', () => {
    expect(sceneRange(scenes, 0, 0)).toEqual({ start: 0, end: 9.5 });
    expect(sceneRange(scenes, 1, 2)).toEqual({ start: 9.5, end: 29 });
  });
  it('has no range for missing, backwards or untimed scenes', () => {
    expect(sceneRange(scenes, 2, 3)).toBeNull();
    expect(sceneRange(scenes, 2, 1)).toBeNull();
    expect(sceneRange([{ startSec: null, durationSec: null }], 0, 0)).toBeNull();
  });
});

describe('cutShort with a title strip', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uvs-shorts-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('keeps the whole picture below the title', async () => {
    // A red line at the very top stands for the video's own text; it must stay visible.
    await ffmpeg(
      [
        ...['-f', 'lavfi', '-i', 'color=blue:s=180x320:r=30:d=2'],
        ...['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '2'],
        ...['-vf', 'drawbox=y=0:h=32:color=red:t=fill', '-pix_fmt', 'yuv420p', 'in.mp4'],
      ],
      { cwd: dir },
    );
    await cutShort({
      source: 'in.mp4',
      out: 'out.mp4',
      dir,
      start: 0,
      end: 2,
      width: 180,
      height: 320,
      mode: 'TITLE_STRIP',
      title: 'A title of sixty characters, which is the most one can have.',
    });
    const v = (await probe(join(dir, 'out.mp4'))).streams.find((s) => s.codec_type === 'video');
    expect([v?.width, v?.height]).toEqual([180, 320]);
    // The picture starts at 14 % (y = 44): its red band is there, not under the title.
    await ffmpeg(
      [
        ...['-ss', '1', '-i', 'out.mp4', '-frames:v', '1', '-vf', 'crop=100:16:40:54'],
        ...['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'band.raw'],
      ],
      { cwd: dir },
    );
    const px = await readFile(join(dir, 'band.raw'));
    let red = 0;
    for (let i = 0; i < px.length; i += 3)
      if ((px[i] ?? 0) > 180 && (px[i + 1] ?? 255) < 60 && (px[i + 2] ?? 255) < 60) red++;
    expect(red / (px.length / 3)).toBeGreaterThan(0.95);
  });
});
