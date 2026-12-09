import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  analyseVideo,
  aspectLabel,
  paceOf,
  parseSceneCuts,
  shotsFromCuts,
  summariseRhythm,
} from './analyse.js';
import { ffmpeg } from './ffmpeg.js';

describe('rhythm maths', () => {
  it('reads cut times from FFmpeg metadata output', () => {
    const out =
      'frame:0    pts:19456   pts_time:1.52\nlavfi.scene_score=0.4\nframe:1 pts_time:3.5\n';
    expect(parseSceneCuts(out)).toEqual([1.52, 3.5]);
    expect(parseSceneCuts('')).toEqual([]);
  });

  it('merges cuts that are too close together or to the ends', () => {
    expect(shotsFromCuts([0.1, 2, 2.2, 5, 5.9], 6)).toEqual({
      cuts: [2, 5],
      shotLengths: [2, 3, 1],
    });
    expect(shotsFromCuts([], 4)).toEqual({ cuts: [], shotLengths: [4] });
  });

  it('names common frame shapes and paces', () => {
    expect(aspectLabel(1920, 1080)).toBe('16:9');
    expect(aspectLabel(1080, 1920)).toBe('9:16');
    expect(aspectLabel(1080, 1350)).toBe('4:5');
    expect(aspectLabel(720, 720)).toBe('1:1');
    expect(aspectLabel(2560, 1080)).toBe('64:27');
    expect(paceOf(1.2)).toBe('FAST');
    expect(paceOf(4)).toBe('MEDIUM');
    expect(paceOf(8)).toBe('SLOW');
  });

  it('summarises a reference', () => {
    const r = summariseRhythm({
      durationSec: 9,
      width: 1080,
      height: 1920,
      fps: 30,
      cuts: [2, 3, 6],
    });
    expect(r).toMatchObject({
      aspect: '9:16',
      shotLengths: [2, 1, 3, 3],
      avgShotSec: 2.25,
      medianShotSec: 2.5,
      pace: 'FAST',
      analysedSec: 9,
    });
  });
});

describe('analyseVideo (real FFmpeg)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uvs-analyse-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('finds the cuts between three shots', async () => {
    const file = join(dir, 'ref.mp4');
    await ffmpeg([
      ...['-f', 'lavfi', '-i', 'color=red:s=320x180:d=1.5:r=25'],
      ...['-f', 'lavfi', '-i', 'color=blue:s=320x180:d=2:r=25'],
      ...['-f', 'lavfi', '-i', 'color=yellow:s=320x180:d=1:r=25'],
      ...['-filter_complex', '[0][1][2]concat=n=3:v=1:a=0', '-pix_fmt', 'yuv420p', file],
    ]);
    const r = await analyseVideo(file);
    expect(r.aspect).toBe('16:9');
    expect(r.width).toBe(320);
    expect(r.fps).toBe(25);
    expect(r.durationSec).toBeCloseTo(4.5, 1);
    expect(r.cuts).toHaveLength(2);
    expect(r.cuts[0]).toBeCloseTo(1.5, 0);
    expect(r.cuts[1]).toBeCloseTo(3.5, 0);
    expect(r.shotLengths).toHaveLength(3);
  });
});
