import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ffmpeg, probe, run } from './ffmpeg.js';
import { encoderThreads, joinClips, type JoinPiece, joinPieces } from './join.js';
import { planTimeline, type Transition } from './timeline.js';

const plan = (transitions: Transition[], fps: number, durationSec = 2) =>
  planTimeline(
    transitions.map((transition) => ({ transition, durationSec, voiceDurationSec: null })),
    fps,
  );
const length = (p: JoinPiece) => (p.kind === 'body' ? p.to - p.from : p.frames);

describe('joinPieces', () => {
  it('shows every scene once and overlaps only transitions', () => {
    const pieces = joinPieces(plan(['NONE', 'FADE', 'CUT'], 30));
    expect(pieces).toEqual([
      { kind: 'body', clip: 0, from: 0, to: 45 },
      { kind: 'transition', clip: 1, name: 'fade', prevFrom: 45, frames: 15 },
      { kind: 'body', clip: 1, from: 15, to: 60 },
      { kind: 'body', clip: 2, from: 0, to: 60 },
    ]);
  });

  it.each([24, 25, 30, 60])('never drifts over sixty scenes at %i fps', (fps) => {
    const kinds: Transition[] = ['SLIDE', 'FADE', 'CUT', 'ZOOM'];
    const timeline = plan(
      Array.from({ length: 60 }, (_, i) => kinds[i % 4] ?? 'CUT'),
      fps,
      3.1,
    );
    const frames = joinPieces(timeline).reduce((n, p) => n + length(p), 0);
    expect(Math.abs(frames - timeline.total * fps)).toBeLessThanOrEqual(1);
  });
});

describe('encoderThreads', () => {
  it('uses one thread where memory is tight', () => {
    expect(encoderThreads(512 * 1024 ** 2)).toContain('-rc-lookahead');
    expect(encoderThreads(4 * 1024 ** 3)).toEqual(['-threads', '4']);
    // 0 or undefined: no limit is set.
    expect(encoderThreads(0)).toEqual(['-threads', '4']);
  });
});

describe('joinClips (real FFmpeg)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uvs-join-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('plays the scenes in order with exactly the planned number of frames', async () => {
    const colours = ['red', 'lime', 'blue', 'white'];
    const timeline = plan(['NONE', 'FADE', 'CUT', 'SLIDE'], 25);
    const clips: string[] = [];
    for (const [i, t] of timeline.scenes.entries()) {
      const name = `c${String(i)}.mp4`;
      const src = `color=${colours[i] ?? 'red'}:s=90x160:r=25`;
      await ffmpeg(
        [
          ...['-f', 'lavfi', '-i', src, '-frames:v', String(t.frames)],
          ...['-pix_fmt', 'yuv420p', name],
        ],
        { cwd: dir },
      );
      clips.push(name);
    }
    const list = await joinClips({ clips, timeline, cwd: dir, threads: ['-threads', '2'] });
    const out = join(dir, 'joined.mp4');
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'libx264', out], { cwd: dir });
    const info = await probe(out);
    expect(Number(info.format.duration)).toBeCloseTo(timeline.total, 1);
    const counted = await run(
      [
        ...['-v', 'error', '-count_frames', '-select_streams', 'v:0'],
        ...['-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', out],
      ],
      { bin: process.env.FFPROBE_PATH || 'ffprobe' },
    );
    expect(Math.abs(Number(counted.trim()) - timeline.total * 25)).toBeLessThanOrEqual(1);
    // The middle of each scene shows that scene's colour.
    for (const [i, t] of timeline.scenes.entries()) {
      const rgb = join(dir, `s${String(i)}.ppm`);
      const at = String(t.start + t.duration / 2);
      await ffmpeg(['-ss', at, '-i', out, '-frames:v', '1', '-vf', 'scale=1:1', rgb]);
      const px = await readFile(rgb);
      const [r = 0, g = 0, b = 0] = px.subarray(-3);
      const want = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [1, 1, 1],
      ][i];
      expect([r, g, b].map((v) => (v > 127 ? 1 : 0))).toEqual(want);
    }
  }, 60_000);
});
