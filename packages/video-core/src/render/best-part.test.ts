import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bestStart, type ClipSample, measureClip, planClipStarts } from './best-part.js';
import { ffmpeg } from './ffmpeg.js';

const samples = (sec: number, at: (t: number) => Partial<ClipSample> = () => ({})): ClipSample[] =>
  Array.from({ length: sec * 2 }, (_, i) => ({
    t: i / 2,
    luma: 120,
    blur: 5,
    move: 4,
    ...at(i / 2),
  }));

describe('bestStart', () => {
  it('keeps the opening when the clip is evenly good or too short to choose from', () => {
    expect(bestStart(samples(20), 20, 5)).toBe(0);
    expect(
      bestStart(
        samples(4, (t) => ({ luma: t < 2 ? 0 : 120 })),
        4,
        5,
      ),
    ).toBe(0);
    expect(bestStart([], 20, 5)).toBe(0);
  });

  it('skips dark, blurred, frozen and shaking parts', () => {
    const until = (bad: Partial<ClipSample>) => samples(20, (t) => (t < 8 ? bad : {}));
    for (const bad of [{ luma: 5 }, { luma: 255 }, { blur: 20 }, { move: 0 }, { move: 60 }])
      expect(bestStart(until(bad), 20, 5)).toBeGreaterThanOrEqual(8);
  });

  it('never runs past the end of the clip', () => {
    const s = samples(10, (t) => (t < 9 ? { luma: 5 } : {}));
    expect(bestStart(s, 10, 4)).toBeLessThanOrEqual(6);
  });
});

describe('planClipStarts', () => {
  const clip = { clipSec: 20, samples: samples(20) };

  it('shows a different part each time the same clip is used', () => {
    const starts = planClipStarts(clip, [
      { duration: 5, start: null },
      { duration: 5, start: null },
      { duration: 5, start: null },
    ]);
    const sorted = [...starts].sort((a, b) => a - b);
    expect((sorted[1] ?? 0) - (sorted[0] ?? 0)).toBeGreaterThanOrEqual(5);
    expect((sorted[2] ?? 0) - (sorted[1] ?? 0)).toBeGreaterThanOrEqual(5);
  });

  it('keeps a chosen start, moved back only when the clip would run out', () => {
    expect(planClipStarts(clip, [{ duration: 5, start: 3 }])).toEqual([3]);
    expect(planClipStarts(clip, [{ duration: 5, start: 19 }])).toEqual([15]);
    expect(planClipStarts(clip, [{ duration: 30, start: 4 }])).toEqual([0]);
    // The automatic scene comes first but still avoids the part chosen for the second.
    expect(
      planClipStarts(clip, [
        { duration: 5, start: null },
        { duration: 5, start: 0 },
      ])[0],
    ).toBeGreaterThanOrEqual(5);
  });
});

describe('measureClip (real FFmpeg)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uvs-best-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('finds the filmed part after a black opening', async () => {
    const file = join(dir, 'clip.mp4');
    await ffmpeg([
      ...['-f', 'lavfi', '-i', 'color=black:s=320x180:d=4:r=25'],
      ...['-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=6:r=25'],
      ...['-filter_complex', '[0][1]concat=n=2:v=1:a=0', '-pix_fmt', 'yuv420p', file],
    ]);
    const clip = await measureClip(file);
    expect(clip.clipSec).toBeCloseTo(10, 0);
    expect(clip.samples.length).toBeGreaterThanOrEqual(19);
    expect(clip.samples.some((s) => s.blur !== null)).toBe(true);
    expect(bestStart(clip.samples, clip.clipSec, 3)).toBeGreaterThanOrEqual(4);
  });
});
