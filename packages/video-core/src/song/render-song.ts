import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav, encodeWav } from '../media/wav.js';
import { ffmpeg } from '../render/ffmpeg.js';
import type { MotionPreset } from '../render/motion.js';
import {
  composeVideo,
  decodeCheck,
  type OutputSettings,
  probe,
  renderSceneClip,
  validateOutput,
} from '../render/render.js';
import { renderThumbnail } from '../render/thumbnail.js';
import type { Timeline } from '../render/timeline.js';
import { animalSound } from './animal-sounds.js';
import { autoEffects } from './effects.js';
import { buildSongAss } from './karaoke.js';
import { planSong, type SongPlan, type SongSectionInput, voicedLines } from './plan.js';
import { cutShort, shortRange } from './shorts.js';
import { renderSoundfontBacking } from './soundfont.js';
import { clap, meow, type MusicStyle, normalise, renderBacking, SR } from './synth.js';
import { measureSpoken, mixInto, renderVocals, SongVoice, type SongVoiceOptions } from './voice.js';
import { youtubePackageMarkdown } from './youtube.js';

/**
 * Song mode, end to end: lyrics → a sung, beat-timed vocal over an original nursery backing →
 * a video with karaoke lyrics over each section's picture or clip → Shorts cut from it, a
 * thumbnail and the YouTube text. Runs with free, offline tools (espeak-ng, ffmpeg).
 */

export interface SongVisual {
  kind: 'image' | 'video';
  /** Absolute path. */
  path: string;
}

export interface SongVideoSection extends SongSectionInput {
  /** Shown at the top as the section starts; null for none. */
  heading?: string | null;
  visual: SongVisual;
  /** A vertical version for Shorts; the wide one is cropped to the middle when left out. */
  visualVertical?: SongVisual | null;
  motion?: MotionPreset;
}

export interface SongShortSpec {
  id: string;
  title: string;
  sections: string[];
  maxSeconds?: number;
  description: string;
}

export interface SongVideoSpec {
  title: string;
  bpm: number;
  sections: SongVideoSection[];
  font?: string;
  highlight?: string;
  voice?: SongVoiceOptions;
  /** The backing band, picked to suit the song: farm, jungle, mountain or playful (default). */
  music?: {
    style?: MusicStyle;
    /** A General MIDI SoundFont (.sf2): play the arrangement on recorded instruments. */
    soundfont?: string;
  };
  output?: OutputSettings;
  shorts?: SongShortSpec[];
  thumbnail?: { frame: string; text: string; subtext?: string; color?: string };
  youtube?: {
    alternativeTitles: string[];
    description: string;
    hashtags: string[];
    tags: string[];
    notes?: string[];
  };
}

export type Progress = (step: string, done?: number, total?: number) => void;

/** Voice, plan and the mixed song (vocals, backing and effects) as `song.wav` in `dir`. */
export async function makeSongAudio(
  spec: SongVideoSpec,
  dir: string,
  progress: Progress = () => undefined,
): Promise<SongPlan> {
  await mkdir(dir, { recursive: true });
  const voice = new SongVoice(join(dir, 'voice'), spec.voice ?? {});
  progress('measuring spoken lines');
  const spoken = await measureSpoken(voice, voicedLines(spec.sections));
  const plan = planSong(spec.sections, { bpm: spec.bpm, spoken });
  progress('singing');
  const vocals = await renderVocals(
    plan,
    voice,
    (l) => (l.kind === 'RESPONSE' ? 'CHORUS' : 'NARRATOR'),
    (d, t) => {
      progress('singing', d, t);
    },
  ).finally(() => {
    voice.close();
  });
  await mixSong(spec, plan, vocals, dir, progress);
  await writeFile(join(dir, 'plan.json'), JSON.stringify(plan, null, 2));
  return plan;
}

/**
 * The backing (code-made instruments, or recorded ones when `music.soundfont` is set), the sound
 * effects and the vocal, mixed and levelled for YouTube into `song.wav`. Also writes vocals.wav
 * and backing.wav beside it.
 */
export async function mixSong(
  spec: SongVideoSpec,
  plan: SongPlan,
  vocals: Float32Array,
  dir: string,
  progress: Progress = () => undefined,
): Promise<void> {
  progress('backing track');
  const style = spec.music?.style ?? 'playful';
  const soundfont = spec.music?.soundfont;
  const backing = soundfont
    ? await renderSoundfontBacking(plan, style, soundfont, dir)
    : renderBacking(plan, style);
  const fx = new Float32Array(backing.length);
  for (const [k, e] of autoEffects(plan).entries()) {
    if (e.kind === 'MEOW') mixInto(fx, meow(k + 1, 0.95 + (k % 3) * 0.06), e.at, 0.55);
    else if (e.kind === 'CLAP') clap(fx, e.at, 0.5, 100 + k);
    else mixInto(fx, animalSound(e.kind, k + 1, 0.97 + (k % 3) * 0.03), e.at, 0.5);
  }
  // Code-made instruments keep their tuned level; recorded ones are denser, so they sit about
  // 11 dB under the voice by loudness (RMS) instead.
  const rms = (b: Float32Array) => {
    let s = 0;
    for (const v of b) s += v * v;
    return Math.sqrt(s / Math.max(1, b.length));
  };
  const backingGain = soundfont ? (0.28 * rms(vocals)) / Math.max(1e-6, rms(backing)) : 0.5;
  const mix = new Float32Array(backing.length);
  for (let i = 0; i < mix.length; i++)
    mix[i] = (backing[i] ?? 0) * backingGain + (vocals[i] ?? 0) * 1.0 + (fx[i] ?? 0);
  normalise(mix, 0.89);
  await writeFile(join(dir, 'song.mix.wav'), encodeWav(mix, SR));
  // Loudness for YouTube and Shorts: about -14 LUFS with peaks under -1.5 dBTP.
  await ffmpeg([
    '-i',
    join(dir, 'song.mix.wav'),
    '-af',
    'loudnorm=I=-14:TP=-1.5:LRA=11',
    '-ar',
    String(SR),
    '-ac',
    '1',
    join(dir, 'song.wav'),
  ]);
  await writeFile(join(dir, 'vocals.wav'), encodeWav(normalise(vocals.slice(), 0.89), SR));
  await writeFile(join(dir, 'backing.wav'), encodeWav(backing, SR));
}

/** Mix again from the saved plan and vocals (new music or effects), without re-voicing. */
export async function remixSongAudio(
  spec: SongVideoSpec,
  dir: string,
  progress: Progress = () => undefined,
): Promise<SongPlan> {
  const plan = JSON.parse(await readFile(join(dir, 'plan.json'), 'utf8')) as SongPlan;
  const vocals = decodeWav(new Uint8Array(await readFile(join(dir, 'vocals.wav')))).samples;
  await mixSong(spec, plan, vocals, dir, progress);
  return plan;
}

/** One scene per section, joined by cuts on whole frames, so the picture follows the music. */
export function sectionTimeline(plan: SongPlan, fps: number): Timeline {
  const scenes = plan.sections.map((s, index) => {
    const a = Math.round(s.start * fps);
    const b = Math.round(s.end * fps);
    return {
      index,
      start: a / fps,
      duration: (b - a) / fps,
      frames: b - a,
      transitionIn: { type: 'CUT' as const, duration: 0 },
      narrationStart: a / fps,
    };
  });
  return { scenes, total: Math.round(plan.total * fps) / fps, fps };
}

/** Render the song video at one size into `dir/<name>/final.mp4`. */
export async function renderSongVideo(
  spec: SongVideoSpec,
  plan: SongPlan,
  dir: string,
  name: string,
  output: OutputSettings,
  progress: Progress = () => undefined,
): Promise<{ file: string; passed: boolean; failed: string[] }> {
  const out = join(dir, name);
  await mkdir(out, { recursive: true });
  const timeline = sectionTimeline(plan, output.fps);
  const vertical = output.height > output.width;
  for (const [i, s] of spec.sections.entries()) {
    const t = timeline.scenes[i];
    if (!t) continue;
    progress(`${name}: scene ${String(i + 1)} of ${String(spec.sections.length)}`);
    const visual = (vertical ? s.visualVertical : null) ?? s.visual;
    await renderSceneClip(
      visual,
      t.duration,
      s.motion ?? 'zoom-in',
      join(out, `scene_${String(i)}.mp4`),
      output,
    );
  }
  const headings = Object.fromEntries(spec.sections.map((s) => [s.id, s.heading ?? null]));
  await writeFile(
    join(out, 'song.ass'),
    buildSongAss(plan, {
      width: output.width,
      height: output.height,
      headings,
      ...(spec.font ? { font: spec.font } : {}),
      ...(spec.highlight ? { highlight: spec.highlight } : {}),
    }),
  );
  progress(`${name}: composing`);
  await composeVideo({
    clips: spec.sections.map((_, i) => `scene_${String(i)}.mp4`),
    timeline,
    narration: [{ file: '../song.wav', start: 0 }],
    ass: 'song.ass',
    music: null,
    sfx: [],
    out: 'final.mp4',
    output,
    cwd: out,
  });
  const file = join(out, 'final.mp4');
  const result = validateOutput(
    await probe(file),
    { ...output, durationSec: timeline.total, cues: [], margins: null },
    await decodeCheck(file),
  );
  return {
    file,
    passed: result.passed,
    failed: result.checks.filter((c) => !c.passed).map((c) => `${c.name}: ${c.detail}`),
  };
}

/** The whole package: main video, vertical master and Shorts, thumbnail and YouTube text. */
export async function renderSongPackage(
  spec: SongVideoSpec,
  dir: string,
  progress: Progress = () => undefined,
): Promise<{ main: string; shorts: string[]; thumbnail: string | null; youtube: string }> {
  const plan = JSON.parse(await readFile(join(dir, 'plan.json'), 'utf8')) as SongPlan;
  const output = spec.output ?? { width: 1920, height: 1080, fps: 30 };
  const main = await renderSongVideo(spec, plan, dir, 'main', output, progress);
  if (!main.passed) throw new Error(`The main video failed checks: ${main.failed.join('; ')}`);

  const shorts: { file: string; title: string; seconds: number; description: string }[] = [];
  if (spec.shorts?.length) {
    const vertical = await renderSongVideo(
      spec,
      plan,
      dir,
      'vertical',
      { width: 1080, height: 1920, fps: output.fps },
      progress,
    );
    if (!vertical.passed)
      throw new Error(`The vertical video failed checks: ${vertical.failed.join('; ')}`);
    for (const s of spec.shorts) {
      const { start, end } = shortRange(plan, s.sections, s.maxSeconds);
      const file = `short-${s.id}.mp4`;
      progress(`short ${s.id}`);
      await cutShort({
        source: 'vertical/final.mp4',
        out: file,
        dir,
        start,
        end,
        fps: output.fps,
        mode: 'COVER',
        title: s.title,
        ...(spec.font ? { font: spec.font } : {}),
      });
      shorts.push({ file, title: s.title, seconds: end - start, description: s.description });
    }
  }

  let thumbnail: string | null = null;
  if (spec.thumbnail) {
    await renderThumbnail({
      frame: spec.thumbnail.frame,
      out: 'thumbnail.jpg',
      dir,
      width: output.width,
      height: output.height,
      text: spec.thumbnail.text,
      ...(spec.thumbnail.subtext ? { subtext: spec.thumbnail.subtext } : {}),
      ...(spec.thumbnail.color ? { color: spec.thumbnail.color } : {}),
      ...(spec.font ? { font: spec.font } : {}),
    });
    thumbnail = join(dir, 'thumbnail.jpg');
  }

  const youtube = join(dir, 'youtube.md');
  if (spec.youtube)
    await writeFile(
      youtube,
      youtubePackageMarkdown({
        title: spec.title,
        ...spec.youtube,
        chapters: plan.sections.map((s) => ({ start: s.start, title: s.title })),
        durationSec: plan.total,
        thumbnail: { file: 'thumbnail.jpg', text: spec.thumbnail?.text ?? '' },
        shorts,
      }),
    );
  return { main: main.file, shorts: shorts.map((s) => join(dir, s.file)), thumbnail, youtube };
}
