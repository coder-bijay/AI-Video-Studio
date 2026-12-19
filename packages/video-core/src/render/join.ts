import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ffmpeg, type RunOptions } from './ffmpeg.js';
import { type Timeline, XFADE } from './timeline.js';

/** One stretch of the finished picture track, in whole frames. */
export type JoinPiece =
  | { kind: 'body'; clip: number; from: number; to: number }
  | { kind: 'transition'; clip: number; name: string; prevFrom: number; frames: number };

/**
 * Cuts the picture track into pieces that need one clip (the part of a scene shown alone) or two
 * (a transition). Scene starts are rounded to frames from the start of the video, so rounding
 * never adds up over a long one.
 */
export function joinPieces(timeline: Timeline): JoinPiece[] {
  const { scenes, fps } = timeline;
  const starts = scenes.map((s) => Math.round(s.start * fps));
  /** Frames each scene shares with the one before it. */
  const overlap = scenes.map((s, i) => {
    const prev = scenes[i - 1];
    if (!prev || !XFADE[s.transitionIn.type] || !(s.transitionIn.duration > 0)) return 0;
    const shared = (starts[i - 1] ?? 0) + prev.frames - (starts[i] ?? 0);
    return Math.max(0, Math.min(shared, prev.frames, s.frames));
  });
  return scenes.flatMap((s, i) => {
    const before = overlap[i] ?? 0;
    const after = overlap[i + 1] ?? 0;
    const prev = scenes[i - 1];
    const pieces: JoinPiece[] = [];
    const name = XFADE[s.transitionIn.type];
    if (before && prev && name)
      pieces.push({
        kind: 'transition',
        clip: i,
        name,
        prevFrom: prev.frames - before,
        frames: before,
      });
    if (s.frames - after > before)
      pieces.push({ kind: 'body', clip: i, from: before, to: s.frames - after });
    return pieces;
  });
}

/**
 * Joins scene clips with their transitions, one piece at a time, and writes an FFmpeg concat list
 * of the pieces. A single command over all clips decodes every one of them at once: 1.3 GB for
 * four 1080p scenes and 2.7 GB for forty, which a small server kills. This way at most two clips
 * are open however long the video is. Returns the list's file name, relative to `cwd`.
 */
export async function joinClips(
  input: { clips: string[]; timeline: Timeline; cwd: string; threads: string[] },
  opts: RunOptions = {},
): Promise<string> {
  const { clips, timeline, cwd, threads } = input;
  const fps = String(timeline.fps);
  const files: string[] = [];
  // The same time and frame base for every piece, so they play back to back as one stream.
  const tidy = `setpts=PTS-STARTPTS,fps=${fps},format=yuv420p,setsar=1`;
  // One decoder thread: each thread keeps whole frames in memory.
  const read = (file: string) => ['-threads', '1', '-i', file];
  for (const [n, p] of joinPieces(timeline).entries()) {
    const clip = clips[p.clip];
    if (clip === undefined) continue;
    const file = `piece_${String(n)}.mp4`;
    const frames = p.kind === 'body' ? p.to - p.from : p.frames;
    const source =
      p.kind === 'body'
        ? [
            ...read(clip),
            '-vf',
            `trim=start_frame=${String(p.from)}:end_frame=${String(p.to)},${tidy}`,
          ]
        : [
            // Only the end of the scene before is needed.
            ...['-ss', (Math.max(0, p.prevFrom - 0.5) / timeline.fps).toFixed(4)],
            ...read(clips[p.clip - 1] ?? clip),
            ...read(clip),
            '-filter_complex',
            [
              `[0:v]trim=end_frame=${String(p.frames)},${tidy},settb=AVTB[a]`,
              `[1:v]trim=end_frame=${String(p.frames)},${tidy},settb=AVTB[b]`,
              `[a][b]xfade=transition=${p.name}:duration=${(p.frames / timeline.fps).toFixed(4)}:offset=0,fps=${fps},format=yuv420p[v]`,
            ].join(';'),
            ...['-map', '[v]'],
          ];
    await ffmpeg(
      [
        ...source,
        ...['-frames:v', String(frames), '-an'],
        // A near-lossless step: the final encode follows.
        ...['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p'],
        ...['-color_range', 'tv', '-video_track_timescale', '90000', ...threads, file],
      ],
      { ...opts, cwd },
    );
    files.push(file);
  }
  const list = 'pieces.txt';
  await writeFile(join(cwd, list), files.map((f) => `file '${f}'\n`).join(''));
  return list;
}

/**
 * Encoder settings for the memory at hand: each x264 thread holds frames of its own, so a small
 * container (under 1.5 GB) encodes with one thread and a short look-ahead.
 */
export function encoderThreads(limitBytes = process.constrainedMemory()): string[] {
  const small = limitBytes > 0 && limitBytes < 1.5 * 1024 ** 3;
  return small
    ? ['-threads', '1', '-filter_complex_threads', '1', '-rc-lookahead', '10']
    : ['-threads', '4'];
}
