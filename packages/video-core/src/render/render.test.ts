import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodePng } from '../media/png.js';
import { buildCues } from '../media/subtitles.js';
import { synthWav } from '../media/wav.js';
import { assColour, assText, buildAss, karaoke, SAFE_AREA } from './ass.js';
import { probe } from './ffmpeg.js';
import { FfmpegMockMotionAdapter } from './mock-motion.js';
import { kenBurnsFilter, motionFor } from './motion.js';
import {
  composeVideo,
  decodeCheck,
  extractPoster,
  renderSceneClip,
  validateOutput,
} from './render.js';
import { musicExpression, sfxDuration, shadeFilter, synthMusic, synthSfx } from './sound.js';
import { planTimeline } from './timeline.js';

describe('timeline', () => {
  it('stretches scenes to fit narration and overlaps transitions', () => {
    const t = planTimeline(
      [
        { durationSec: 2, voiceDurationSec: 3, transition: 'CUT' },
        { durationSec: 4, voiceDurationSec: 1, transition: 'FADE' },
        { durationSec: 1, voiceDurationSec: null, transition: 'CUT' },
      ],
      30,
    );
    const [a, b, c] = t.scenes;
    // Scene 1: 3 s narration + tail + outgoing fade.
    expect(a?.duration).toBeCloseTo(Math.ceil((3 + 0.35 + 0.5) * 30) / 30, 3);
    expect(b?.start).toBeCloseTo((a?.duration ?? 0) - 0.5, 3);
    expect(b?.narrationStart).toBeCloseTo((b?.start ?? 0) + 0.5, 3);
    expect(c?.start).toBeCloseTo((b?.start ?? 0) + (b?.duration ?? 0), 3);
    expect(t.total).toBeCloseTo((c?.start ?? 0) + (c?.duration ?? 0), 3);
    for (const s of t.scenes) expect(Math.round(s.duration * 30)).toBe(s.frames);
    // Narration never runs into the next transition.
    expect((a?.narrationStart ?? 0) + 3).toBeLessThanOrEqual((b?.start ?? 0) + 0.001);
  });
});

describe('templates', () => {
  it('reads camera moves from motion prompts', () => {
    expect(motionFor('Slow zoom out to reveal')).toBe('zoom-out');
    expect(motionFor('camera pans to the left')).toBe('pan-left');
    expect(motionFor('tracking across the room')).toBe('pan-right');
    expect(motionFor('hold, static shot')).toBe('still');
    expect(motionFor('')).toBe('zoom-in');
    expect(kenBurnsFilter('zoom-in', 1080, 1920, 30, 90)).toContain('zoompan=');
  });
  it('treats text as data in ASS and keeps it inside safe areas', () => {
    expect(assText('{\\b1}Hi\\N there}\nnext')).toBe('b1HiN there\\Nnext');
    const { ass, margins } = buildAss({
      width: 1080,
      height: 1920,
      title: { text: 'Why cats purr', start: 0, end: 2 },
      overlays: [{ start: 0, end: 3, text: '25–150 Hz' }],
      captions: [{ index: 1, start: 0.5, end: 2, text: 'बिरालो किन घुर्घुराउँछ?' }],
    });
    expect(ass).toContain('PlayResY: 1920');
    expect(ass).toContain('Dialogue: 0,0:00:00.50,0:00:02.00,Caption,,0,0,0,,बिरालो किन घुर्घुराउँछ?');
    expect(margins.bottom).toBe(Math.round(1920 * SAFE_AREA.captionBottom));
  });

  it('puts a text watermark in the chosen bottom corner for the whole video', () => {
    const base = { width: 1080, height: 1920, title: null, overlays: [], captions: [] };
    const right = buildAss({
      ...base,
      watermark: { text: '{\\b1}@MyChannel', position: 'BOTTOM_RIGHT', end: 12 },
    }).ass;
    expect(right).toContain('Dialogue: 3,0:00:00.00,0:00:12.00,MarkRight,,0,0,0,,b1@MyChannel');
    // Right-aligned at the bottom (alignment 3), 4 % from the edges, 70 % opaque.
    expect(right).toMatch(/Style: MarkRight,Noto Sans,46,&H4DFFFFFF,.*,3,43,43,77,1/);
    const left = buildAss({
      ...base,
      watermark: { text: 'Kids Science', position: 'BOTTOM_LEFT', end: 5 },
    }).ass;
    expect(left).toContain(',MarkLeft,,0,0,0,,Kids Science');
    expect(buildAss(base).ass).not.toContain('Dialogue: 3,');
  });

  it('turns #RRGGBB into an ASS colour (blue, green, red order)', () => {
    expect(assColour('#FF8000')).toBe('&H000080FF');
    expect(assColour('12abEF', 0x50)).toBe('&H50EFAB12');
    expect(() => assColour('red')).toThrow();
  });

  it('lights caption words up as they are spoken, sharing the cue by word length', () => {
    const cue = { index: 1, start: 1, end: 3, text: 'Cats purr\nwhen happy {x}' };
    const k = karaoke(cue);
    expect(k).toBe('{\\kf43}Cats {\\kf44}purr\\N{\\kf43}when {\\kf53}happy {\\kf17}x');
    const cs = [...k.matchAll(/kf(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0);
    expect(cs).toBe(200);
    const ass = buildAss({
      width: 1080,
      height: 1920,
      title: null,
      overlays: [],
      captions: [cue],
      highlightWords: true,
    }).ass;
    // Words wait in white (secondary) and fill with the highlight (primary).
    expect(ass).toMatch(/Style: Caption,[^,]+,\d+,&H003FD2FF,&H00FFFFFF,/);
    expect(ass).toContain(`Caption,,0,0,0,,${k}`);
  });

  it('applies a brand kit: accent title, caption style and an end card', () => {
    const base = {
      width: 1080,
      height: 1920,
      title: { text: 'Hi', start: 0, end: 2 },
      overlays: [],
      captions: [{ index: 1, start: 0, end: 1, text: 'Hello' }],
    };
    const plain = buildAss(base).ass;
    // Without a brand kit, nothing changes: white title and captions, no end card.
    expect(plain).toMatch(/Style: Title,Noto Sans,\d+,&H00FFFFFF,/);
    expect(plain).toMatch(/Style: Caption,Noto Sans,\d+,&H00FFFFFF,.*,1,3,0,2,/);
    expect(plain).not.toContain(',EndCard,');

    const brand = (captionStyle: 'OUTLINE' | 'BOX' | 'ACCENT') =>
      buildAss({
        ...base,
        brand: {
          accentColor: '#00C2FF',
          captionStyle,
          endCard: { text: '{\\b1}Follow for more', start: 8, end: 10 },
        },
      }).ass;
    const accent = brand('ACCENT');
    expect(accent).toMatch(/Style: Title,Noto Sans,\d+,&H00FFC200,/);
    expect(accent).toMatch(/Style: Caption,Noto Sans,\d+,&H00FFC200,/);
    expect(accent).toMatch(/Style: EndCard,Noto Sans,\d+,&H00FFC200,/);
    // The end card is plain text, centred, over its own seconds.
    expect(accent).toContain(
      'Dialogue: 2,0:00:08.00,0:00:10.00,EndCard,,0,0,0,,{\\fad(300,200)}b1Follow for more',
    );
    // A dark box: border style 3, white text.
    expect(brand('BOX')).toMatch(
      /Style: Caption,Noto Sans,\d+,&H00FFFFFF,&H00FFFFFF,&H50000000,.*,3,\d+,0,2,/,
    );
    expect(brand('OUTLINE')).toMatch(/Style: Caption,Noto Sans,\d+,&H00FFFFFF,/);
    // An empty end card is left out.
    expect(
      buildAss({
        ...base,
        brand: {
          accentColor: '#00C2FF',
          captionStyle: 'OUTLINE',
          endCard: { text: ' ', start: 8, end: 10 },
        },
      }).ass,
    ).not.toContain(',EndCard,,');
  });
});

describe('render (real FFmpeg, small output)', () => {
  let dir: string;
  const o = { width: 180, height: 320, fps: 30 };
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uvs-render-test-'));
    await writeFile(
      join(dir, 'a.png'),
      encodePng(90, 160, (x, y) => [200, (y * 2) % 255, x]),
    );
    await writeFile(
      join(dir, 'b.png'),
      encodePng(160, 90, (x) => [20, 80, (x * 3) % 255]),
    );
    await writeFile(join(dir, 'n0.wav'), synthWav(1.2));
    await writeFile(join(dir, 'n1.wav'), synthWav(0.8));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('turns a full-range JPEG photo into a standard yuv420p clip (QA: uploaded photo failed "pixel format")', async () => {
    const { execFileSync } = await import('node:child_process');
    const jpg = join(dir, 'photo.jpg');
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-i',
      join(dir, 'a.png'),
      '-pix_fmt',
      'yuvj420p',
      jpg,
    ]);
    const pix = async (f: string) =>
      (await probe(f)).streams.find((x) => x.codec_type === 'video')?.pix_fmt;
    expect(await pix(jpg)).toBe('yuvj420p');
    for (const [kind, path] of [
      ['image', jpg],
      ['video', jpg],
    ] as const) {
      const out = join(dir, `jpeg-${kind}.mp4`);
      await renderSceneClip({ kind, path }, 1, 'zoom-in', out, o);
      expect(await pix(out)).toBe('yuv420p');
    }
  });

  it('renders mixed scenes with a transition, narration and captions, and passes checks (AC-09.1/3)', async () => {
    const motion = new FfmpegMockMotionAdapter();
    const clip = await motion.animate({
      image: encodePng(40, 70, () => [10, 200, 90]),
      mimeType: 'image/png',
      prompt: 'p',
      durationSec: 2,
    });
    await writeFile(join(dir, 'ai.mp4'), clip.video);

    const t = planTimeline(
      [
        { durationSec: 1, voiceDurationSec: 1.2, transition: 'CUT' },
        { durationSec: 1, voiceDurationSec: 0.8, transition: 'FADE' },
        { durationSec: 1, voiceDurationSec: null, transition: 'CUT' },
      ],
      o.fps,
    );
    await renderSceneClip(
      { kind: 'image', path: join(dir, 'a.png') },
      t.scenes[0]?.duration ?? 0,
      'zoom-in',
      join(dir, 's0.mp4'),
      o,
    );
    await renderSceneClip(
      { kind: 'image', path: join(dir, 'b.png') },
      t.scenes[1]?.duration ?? 0,
      'pan-left',
      join(dir, 's1.mp4'),
      o,
    );
    // AI-animated scene: a clip longer or shorter than the scene is trimmed or looped to fit.
    await renderSceneClip(
      { kind: 'video', path: join(dir, 'ai.mp4') },
      t.scenes[2]?.duration ?? 0,
      'still',
      join(dir, 's2.mp4'),
      o,
    );

    const cues = buildCues([
      { start: t.scenes[0]?.narrationStart ?? 0, duration: 1.2, text: 'Cats purr.' },
      { start: t.scenes[1]?.narrationStart ?? 0, duration: 0.8, text: 'बिरालो।' },
    ]);
    const { ass, margins } = buildAss({
      width: o.width,
      height: o.height,
      title: { text: 'Title', start: 0, end: 1 },
      overlays: [],
      captions: cues,
    });
    await writeFile(join(dir, 'text.ass'), ass);
    await composeVideo({
      clips: ['s0.mp4', 's1.mp4', 's2.mp4'],
      timeline: t,
      narration: [
        { file: 'n0.wav', start: t.scenes[0]?.narrationStart ?? 0 },
        { file: 'n1.wav', start: t.scenes[1]?.narrationStart ?? 0 },
      ],
      ass: 'text.ass',
      out: 'out.mp4',
      output: o,
      cwd: dir,
    });
    const file = join(dir, 'out.mp4');
    const p = await probe(file);
    const result = validateOutput(
      p,
      { ...o, durationSec: t.total, cues, margins },
      await decodeCheck(file),
    );
    expect(result.checks.filter((c) => !c.passed)).toEqual([]);
    expect(result.passed).toBe(true);

    await extractPoster(file, 0.5, join(dir, 'poster.jpg'));
    expect((await probe(join(dir, 'poster.jpg'))).streams[0]?.codec_name).toBe('mjpeg');
  }, 60_000);

  it('joins a transition after a cut (concat and xfade output different timebases)', async () => {
    const t = planTimeline(
      [
        { durationSec: 1, voiceDurationSec: null, transition: 'CUT' },
        { durationSec: 1, voiceDurationSec: null, transition: 'CUT' },
        { durationSec: 1, voiceDurationSec: null, transition: 'FADE' },
        { durationSec: 1, voiceDurationSec: null, transition: 'FADE' },
      ],
      o.fps,
    );
    const clips: string[] = [];
    for (const [i, sc] of t.scenes.entries()) {
      clips.push(`tb${String(i)}.mp4`);
      await renderSceneClip(
        { kind: 'image', path: join(dir, i % 2 ? 'b.png' : 'a.png') },
        sc.duration,
        'still',
        join(dir, `tb${String(i)}.mp4`),
        o,
      );
    }
    await composeVideo({
      clips,
      timeline: t,
      narration: [],
      ass: null,
      out: 'tb.mp4',
      output: o,
      cwd: dir,
    });
    const p = await probe(join(dir, 'tb.mp4'));
    expect(Number(p.format.duration)).toBeCloseTo(t.total, 1);
  }, 60_000);

  it('grades scenes, lays original music under the voice and places sound effects', async () => {
    const t = planTimeline(
      [
        { durationSec: 1.5, voiceDurationSec: 1.2, transition: 'CUT' },
        { durationSec: 1.5, voiceDurationSec: null, transition: 'FADE' },
      ],
      o.fps,
    );
    await renderSceneClip(
      { kind: 'image', path: join(dir, 'a.png') },
      t.scenes[0]?.duration ?? 0,
      'still',
      join(dir, 'g0.mp4'),
      o,
      {},
      'WARM',
    );
    await renderSceneClip(
      { kind: 'image', path: join(dir, 'a.png') },
      t.scenes[1]?.duration ?? 0,
      'still',
      join(dir, 'g1.mp4'),
      o,
      {},
      'COOL',
    );
    // The grade really changes the picture: warm is redder than cool from the same still.
    const mean = async (f: string) => {
      await extractPoster(join(dir, f), 0.2, join(dir, `${f}.png`));
      const { ffmpeg } = await import('./ffmpeg.js');
      await ffmpeg([
        '-i',
        join(dir, `${f}.png`),
        '-vf',
        'scale=1:1,format=rgb24',
        '-f',
        'rawvideo',
        join(dir, `${f}.rgb`),
      ]);
      return [...(await readFile(join(dir, `${f}.rgb`)))];
    };
    const [warm, cool] = [await mean('g0.mp4'), await mean('g1.mp4')];
    // Red minus blue is higher for the warm grade.
    expect((warm[0] ?? 0) - (warm[2] ?? 0)).toBeGreaterThan((cool[0] ?? 0) - (cool[2] ?? 0));

    await synthMusic('UPBEAT', 120, t.total, join(dir, 'music.wav'));
    await synthSfx('WHOOSH', join(dir, 'whoosh.wav'));
    await composeVideo({
      clips: ['g0.mp4', 'g1.mp4'],
      timeline: t,
      narration: [{ file: 'n0.wav', start: t.scenes[0]?.narrationStart ?? 0 }],
      ass: null,
      music: { file: 'music.wav', volume: 0.5 },
      sfx: [{ file: 'whoosh.wav', start: t.scenes[1]?.start ?? 0 }],
      out: 'mixed.mp4',
      output: o,
      cwd: dir,
    });
    const file = join(dir, 'mixed.mp4');
    const r = validateOutput(
      await probe(file),
      { ...o, durationSec: t.total, cues: [], margins: null },
      await decodeCheck(file),
    );
    expect(r.checks.filter((c) => !c.passed)).toEqual([]);
  }, 60_000);

  it('overlays a logo in a bottom corner without changing size or length', async () => {
    const t = planTimeline([{ durationSec: 1, voiceDurationSec: 0.8, transition: 'CUT' }], o.fps);
    // A dark scene and a pure white logo: the corner gets bright, the opposite corner stays dark.
    await writeFile(
      join(dir, 'dark.png'),
      encodePng(90, 160, () => [10, 10, 10]),
    );
    await writeFile(
      join(dir, 'logo.png'),
      encodePng(60, 30, () => [255, 255, 255]),
    );
    await renderSceneClip(
      { kind: 'image', path: join(dir, 'dark.png') },
      t.scenes[0]?.duration ?? 0,
      'still',
      join(dir, 'd0.mp4'),
      o,
    );
    await composeVideo({
      clips: ['d0.mp4'],
      timeline: t,
      narration: [{ file: 'n1.wav', start: t.scenes[0]?.narrationStart ?? 0 }],
      ass: null,
      logo: { file: 'logo.png', position: 'BOTTOM_RIGHT' },
      out: 'logo.mp4',
      output: o,
      cwd: dir,
    });
    const file = join(dir, 'logo.mp4');
    const r = validateOutput(
      await probe(file),
      { ...o, durationSec: t.total, cues: [], margins: null },
      await decodeCheck(file),
    );
    expect(r.checks.filter((c) => !c.passed)).toEqual([]);
    await extractPoster(file, 0.5, join(dir, 'logo.png.jpg'));
    const { ffmpeg } = await import('./ffmpeg.js');
    await ffmpeg([
      '-i',
      join(dir, 'logo.png.jpg'),
      '-vf',
      'format=gray',
      '-f',
      'rawvideo',
      join(dir, 'logo.gray'),
    ]);
    const px = await readFile(join(dir, 'logo.gray'));
    const at = (x: number, y: number) => px[y * o.width + x] ?? 0;
    // Logo: 14 % of 180 = 25 px wide, 7 px in from the right and bottom edges.
    expect(at(o.width - 7 - 12, o.height - 7 - 6)).toBeGreaterThan(120);
    expect(at(7 + 12, o.height - 7 - 6)).toBeLessThan(40);
  }, 60_000);

  it('builds music and grades from plain settings', () => {
    for (const mood of ['CALM', 'UPBEAT', 'PLAYFUL', 'EPIC', 'CORPORATE'] as const) {
      const e = musicExpression(mood, 112);
      expect(e).toContain('sin(2*PI*');
      // Nothing that would end the filter option or graph early.
      expect(e).not.toMatch(/[:;'[\]]/);
    }
    // Tempo is clamped to a sensible range.
    expect(musicExpression('UPBEAT', 999)).toBe(musicExpression('UPBEAT', 180));
    expect(shadeFilter('NONE')).toBeNull();
    expect(shadeFilter(null)).toBeNull();
    expect(shadeFilter('VIGNETTE')).toContain('vignette');
  });

  it('makes the nursery bed, meow and clap in code, at the asked length', async () => {
    await synthMusic('NURSERY', 112, 3, join(dir, 'nursery.wav'));
    const bed = await probe(join(dir, 'nursery.wav'));
    expect(Number(bed.format.duration)).toBeCloseTo(3, 1);
    for (const kind of ['MEOW', 'CLAP'] as const) {
      await synthSfx(kind, join(dir, `${kind}.wav`));
      const p = await probe(join(dir, `${kind}.wav`));
      expect(Number(p.format.duration)).toBeCloseTo(sfxDuration(kind), 2);
      expect(p.streams[0]?.channels).toBe(2);
    }
  });

  it('flags wrong size, frame rate, length and missing audio', async () => {
    const p = {
      format: { format_name: 'mov,mp4,m4a', duration: '3.0', size: '1' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 720,
          height: 1280,
          pix_fmt: 'yuv420p',
          avg_frame_rate: '25/1',
        },
      ],
    };
    const r = validateOutput(
      p,
      {
        width: 1080,
        height: 1920,
        fps: 30,
        durationSec: 5,
        cues: [{ start: 1, end: 9 }],
        margins: null,
      },
      null,
    );
    expect(r.passed).toBe(false);
    expect(r.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([
      'dimensions',
      'frame rate',
      'duration',
      'audio codec',
      'audio length',
      'subtitle timing',
    ]);
  });
});

describe('ffmpeg binary resolution', () => {
  it('treats a blank FFMPEG_PATH as unset', async () => {
    const before = process.env.FFMPEG_PATH;
    process.env.FFMPEG_PATH = '';
    try {
      const { run } = await import('./ffmpeg.js');
      await expect(run(['-version'])).resolves.toContain('ffmpeg version');
    } finally {
      if (before === undefined) delete process.env.FFMPEG_PATH;
      else process.env.FFMPEG_PATH = before;
    }
  });
});
