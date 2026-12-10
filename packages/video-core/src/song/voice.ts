import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav, encodeWav } from '../media/wav.js';
import { ffmpeg } from '../render/ffmpeg.js';
import { type NaturalVoiceOptions, PiperNe } from './natural-voice.js';
import type { SongLine, SongPlan, SpokenLengths } from './plan.js';
import { midiHz, noise, SR } from './synth.js';

/**
 * Free, offline voices for songs. espeak-ng cannot sing, so each sung word is spoken on one flat
 * pitch (SSML pitch range 0) and then tuned to its note and stretched to its beats with
 * Rubber Band (through ffmpeg). The result is a robotic but in-tune, on-beat vocal: a stand-in
 * until a natural singing voice is added. Spoken lines and the children's chorus use plain speech.
 */

export interface SongVoiceOptions {
  binary?: string;
  /** espeak-ng language code (Nepali by default). */
  language?: string;
  /** espeak-ng voice variant for singing and narration. */
  variant?: string;
  /** Measured pitch of the flat voice at `-p 99`, for tuning. f3 is about 305 Hz. */
  flatPitchHz?: number;
  /**
   * A natural Nepali voice (Piper) instead of espeak-ng: spoken lines are said naturally, and
   * sung lines are said naturally and then fitted to the beat and lightly to the tune, word by word.
   */
  natural?: NaturalVoiceOptions;
  signal?: AbortSignal;
}

function run(bin: string, args: string[], stdin: string, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const child = execFile(bin, args, { timeout: 60_000, signal }, (err) => {
      if (err) reject(err instanceof Error ? err : new Error(`${bin} failed`));
      else resolve();
    });
    child.stdin?.end(stdin);
  });
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function readMono(file: string): Promise<Float32Array> {
  return decodeWav(new Uint8Array(await readFile(file))).samples;
}

/** Trim leading and trailing silence and convert to 48 kHz mono 16-bit. */
const TRIM =
  'silenceremove=start_periods=1:start_threshold=-42dB,areverse,silenceremove=start_periods=1:start_threshold=-42dB,areverse';

export class SongVoice {
  private readonly cache = new Map<string, Float32Array>();
  private n = 0;
  private readonly piper: PiperNe | null;
  constructor(
    private readonly dir: string,
    private readonly o: SongVoiceOptions = {},
  ) {
    this.piper = o.natural ? new PiperNe(o.natural) : null;
  }

  /** True when lines are voiced naturally: sung lines then go through `singLine`. */
  get natural(): boolean {
    return this.piper !== null;
  }

  close() {
    this.piper?.close();
  }

  /** Piper into a 48 kHz mono file; returns its samples and each word's time. */
  private async piperSay(text: string, speaker: number, lengthScale?: number) {
    if (!this.piper) throw new Error('No natural voice configured');
    await mkdir(this.dir, { recursive: true });
    const raw = join(this.dir, `p${String(this.n++)}.wav`);
    const r = await this.piper.say(text, raw, speaker, lengthScale);
    const wav = `${raw}.48k.wav`;
    await ffmpeg(['-i', raw, '-ac', '1', '-ar', String(SR), wav], { signal: this.o.signal });
    return { samples: await readMono(wav), words: r.words };
  }

  private async rubber(samples: Float32Array, tempo: number, pitch: number): Promise<Float32Array> {
    await mkdir(this.dir, { recursive: true });
    const a = join(this.dir, `r${String(this.n++)}.wav`);
    const b = `${a}.o.wav`;
    await writeFile(a, encodeWav(samples, SR));
    await ffmpeg(
      [
        '-i',
        a,
        '-af',
        `rubberband=tempo=${tempo.toFixed(4)}:pitch=${pitch.toFixed(4)}:formant=preserved:pitchq=quality:transients=smooth`,
        '-ac',
        '1',
        '-ar',
        String(SR),
        b,
      ],
      { signal: this.o.signal },
    );
    return readMono(b);
  }

  /**
   * A sung line in the natural voice: the whole line is said once (so it keeps natural
   * pronunciation and flow), cut into words, and each word is stretched onto its beats and
   * nudged toward its note. Returns each piece with the time it starts in the song.
   */
  async singLine(line: SongLine): Promise<{ at: number; samples: Float32Array }[]> {
    const nat = this.o.natural;
    if (!nat || line.words.length === 0) return [];
    const { samples, words } = await this.piperSay(line.text, nat.speaker);
    const notes = line.words.map((w) => w.note ?? 64);
    const centre = notes.reduce((a, b) => a + b, 0) / notes.length;
    const melody = nat.melody ?? 0.55;
    const pieces: { at: number; samples: Float32Array }[] = [];
    if (words.length !== line.words.length || (nat.fit ?? 'line') === 'line') {
      // The whole line, said naturally, spread evenly over its span (also the fallback when the
      // words cannot be matched one to one).
      const first = line.words[0];
      const last = line.words[line.words.length - 1];
      if (!first || !last) return [];
      const span = Math.max(0.3, last.end - first.start);
      const s0 = Math.round((words[0]?.[0] ?? 0) * SR);
      const s1 = Math.round((words[words.length - 1]?.[1] ?? samples.length / SR) * SR);
      const seg = samples.slice(s0, Math.max(s0 + 1, s1));
      const tempo = Math.min(2.5, Math.max(0.4, seg.length / SR / (span * 0.97)));
      pieces.push({
        at: first.start,
        samples: fadeEdges(await this.rubber(seg, tempo, 1), 0.01, 0.04),
      });
      if (words.length === line.words.length) {
        // Move each word's timing to where the voice really says it, so the karaoke and the
        // characters' mouths follow the voice.
        const t0 = s0 / SR;
        const map = (t: number) => first.start + (t - t0) / tempo;
        for (const [i, w] of line.words.entries()) {
          const [a, b] = words[i] ?? [0, 0];
          const start = map(a);
          const end = Math.max(start + 0.05, map(b));
          const n = Math.max(1, w.syllables.length);
          w.syllables = Array.from({ length: n }, (_, k) => start + ((end - start) * k) / n);
          w.start = start;
          w.end = end;
        }
      }
      return pieces;
    }
    const pad = 0.012;
    for (const [i, w] of line.words.entries()) {
      const [a, b] = words[i] ?? [0, 0];
      const s0 = Math.max(0, Math.round((a - pad) * SR));
      const s1 = Math.min(samples.length, Math.round((b + pad) * SR));
      const seg = samples.slice(s0, Math.max(s0 + 1, s1));
      const target = Math.max(0.1, (w.end - w.start) * 0.94);
      const tempo = Math.min(2.5, Math.max(0.4, seg.length / SR / target));
      const pitch = 2 ** ((melody * ((w.note ?? centre) - centre)) / 12);
      const out = fadeEdges(await this.rubber(seg, tempo, pitch), 0.012, 0.03);
      pieces.push({ at: w.start - pad, samples: out });
    }
    return pieces;
  }

  private get voice() {
    return `${this.o.language ?? 'ne'}+${this.o.variant ?? 'f3'}`;
  }

  private async espeak(args: string[], text: string): Promise<string> {
    await mkdir(this.dir, { recursive: true });
    const raw = join(this.dir, `e${String(this.n++)}.wav`);
    await run(this.o.binary ?? 'espeak-ng', [...args, '-w', raw, '--stdin'], text, this.o.signal);
    return raw;
  }

  /** One word sung on `note` (MIDI), lasting `seconds` (the word's beats, less a little air). */
  async sing(word: string, note: number, seconds: number): Promise<Float32Array> {
    const key = `${word}|${String(note)}|${seconds.toFixed(3)}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const raw = await this.espeak(
      ['-m', '-p', '99', '-v', this.voice],
      `<speak><prosody range="0%" rate="85%">${xml(word)}</prosody></speak>`,
    );
    const trimmed = `${raw}.t.wav`;
    await ffmpeg(['-i', raw, '-af', TRIM, '-ac', '1', '-ar', String(SR), trimmed], {
      signal: this.o.signal,
    });
    const src = (await readMono(trimmed)).length / SR;
    const target = Math.max(0.12, seconds * 0.9);
    const tempo = Math.min(4, Math.max(0.25, src / target));
    const pitch = midiHz(note) / (this.o.flatPitchHz ?? 305);
    const tuned = `${raw}.s.wav`;
    await ffmpeg(
      [
        '-i',
        trimmed,
        '-af',
        `rubberband=tempo=${tempo.toFixed(4)}:pitch=${pitch.toFixed(4)}:formant=preserved:pitchq=quality:transients=smooth`,
        '-ac',
        '1',
        '-ar',
        String(SR),
        tuned,
      ],
      { signal: this.o.signal },
    );
    const out = fadeEdges(await readMono(tuned), 0.006, 0.03);
    this.cache.set(key, out);
    return out;
  }

  /** A spoken line: the narrator, or a chorus of three slightly different "children". */
  async speak(text: string, voice: 'NARRATOR' | 'CHORUS'): Promise<Float32Array> {
    const key = `${voice}|${text}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const nat = this.o.natural;
    if (nat) {
      let out: Float32Array;
      if (voice === 'CHORUS') {
        // Three different speakers, a little brighter and a hair apart: a group of children.
        const speakers = nat.chorusSpeakers ?? [
          (nat.speaker + 3) % 18,
          (nat.speaker + 7) % 18,
          (nat.speaker + 11) % 18,
        ];
        const copies: Float32Array[] = [];
        for (const sp of speakers) {
          const said = await this.piperSay(text, sp, 0.95);
          copies.push(await this.rubber(trimSilence(said.samples), 1, 1.06));
        }
        const delays = [0, Math.round(0.022 * SR), Math.round(0.041 * SR)];
        const len = Math.max(...copies.map((c, i) => c.length + (delays[i] ?? 0)));
        out = new Float32Array(len);
        copies.forEach((c, i) => {
          mixInto(out, c, (delays[i] ?? 0) / SR, 0.45);
        });
      } else {
        out = trimSilence((await this.piperSay(text, nat.speaker)).samples);
      }
      out = fadeEdges(out, 0.005, 0.03);
      this.cache.set(key, out);
      return out;
    }
    const raw = await this.espeak(
      voice === 'CHORUS'
        ? ['-p', '95', '-s', '155', '-v', `${this.o.language ?? 'ne'}+f4`]
        : ['-p', '72', '-s', '150', '-v', this.voice],
      text,
    );
    const trimmed = `${raw}.t.wav`;
    await ffmpeg(['-i', raw, '-af', TRIM, '-ac', '1', '-ar', String(SR), trimmed], {
      signal: this.o.signal,
    });
    let out = await readMono(trimmed);
    if (voice === 'CHORUS') {
      const copies: Float32Array[] = [out];
      for (const [k, p] of [1.03, 0.97].entries()) {
        const f = `${raw}.c${String(k)}.wav`;
        await ffmpeg(
          [
            '-i',
            trimmed,
            '-af',
            `rubberband=pitch=${String(p)}:formant=preserved`,
            '-ac',
            '1',
            '-ar',
            String(SR),
            f,
          ],
          { signal: this.o.signal },
        );
        copies.push(await readMono(f));
      }
      const delays = [0, Math.round(0.028 * SR), Math.round(0.051 * SR)];
      const len = Math.max(...copies.map((c, i) => c.length + (delays[i] ?? 0)));
      const mix = new Float32Array(len);
      copies.forEach((c, i) => {
        mixInto(mix, c, (delays[i] ?? 0) / SR, 0.5);
      });
      out = mix;
    }
    out = fadeEdges(out, 0.005, 0.03);
    this.cache.set(key, out);
    return out;
  }
}

/** Drop leading and trailing near-silence (below about -40 dB). */
export function trimSilence(buf: Float32Array, threshold = 0.01): Float32Array {
  let a = 0;
  let b = buf.length - 1;
  while (a < b && Math.abs(buf[a] ?? 0) < threshold) a++;
  while (b > a && Math.abs(buf[b] ?? 0) < threshold) b--;
  return buf.slice(
    Math.max(0, a - Math.round(0.01 * SR)),
    Math.min(buf.length, b + Math.round(0.02 * SR)),
  );
}

export function fadeEdges(buf: Float32Array, inSec: number, outSec: number): Float32Array {
  const a = Math.round(inSec * SR);
  const b = Math.round(outSec * SR);
  for (let i = 0; i < Math.min(a, buf.length); i++) buf[i] = (buf[i] ?? 0) * (i / a);
  for (let i = 0; i < Math.min(b, buf.length); i++) {
    const j = buf.length - 1 - i;
    buf[j] = (buf[j] ?? 0) * (i / b);
  }
  return buf;
}

export function mixInto(dst: Float32Array, src: Float32Array, at: number, gain: number) {
  const o = Math.round(at * SR);
  for (let i = 0; i < src.length; i++) {
    const j = o + i;
    if (j >= 0 && j < dst.length) dst[j] = (dst[j] ?? 0) + (src[i] ?? 0) * gain;
  }
}

/** A small room: four feedback combs and two all-passes (Schroeder), mixed in lightly. */
export function roomReverb(dry: Float32Array, wet = 0.18): Float32Array {
  const combs = [1557, 1617, 1491, 1422].map((d) => ({
    buf: new Float32Array(Math.round((d * SR) / 44100)),
    p: 0,
  }));
  const aps = [225, 556].map((d) => ({
    buf: new Float32Array(Math.round((d * SR) / 44100)),
    p: 0,
  }));
  const out = new Float32Array(dry.length);
  for (let i = 0; i < dry.length; i++) {
    const x = dry[i] ?? 0;
    let s = 0;
    for (const c of combs) {
      const y = c.buf[c.p] ?? 0;
      c.buf[c.p] = x + y * 0.78;
      c.p = (c.p + 1) % c.buf.length;
      s += y;
    }
    s /= combs.length;
    for (const a of aps) {
      const y = a.buf[a.p] ?? 0;
      const v = s + y * 0.5;
      a.buf[a.p] = v;
      a.p = (a.p + 1) % a.buf.length;
      s = y - v * 0.5;
    }
    out[i] = x + s * wet;
  }
  return out;
}

/** Measure every spoken line, so the plan can give each whole half-bars. */
export async function measureSpoken(
  voice: SongVoice,
  lines: { key: string; text: string; voice: 'NARRATOR' | 'CHORUS' }[],
): Promise<SpokenLengths> {
  const out: SpokenLengths = {};
  for (const l of lines) out[l.key] = (await voice.speak(l.text, l.voice)).length / SR;
  return out;
}

/** The lead vocal for a whole plan: every sung word on its note, every spoken line in place. */
export async function renderVocals(
  plan: SongPlan,
  voice: SongVoice,
  voiceFor: (line: SongPlan['lines'][number]) => 'NARRATOR' | 'CHORUS',
  onProgress?: (done: number, total: number) => void,
): Promise<Float32Array> {
  const buf = new Float32Array(Math.round(plan.total * SR));
  const rnd = noise(3);
  for (const [i, line] of plan.lines.entries()) {
    if (line.kind === 'SUNG' && voice.natural) {
      for (const p of await voice.singLine(line)) mixInto(buf, p.samples, p.at, 0.9);
    } else if (line.kind === 'SUNG') {
      for (const w of line.words) {
        const sung = await voice.sing(w.text, w.note ?? 64, w.end - w.start);
        // A hair of human timing: a few milliseconds early or late.
        mixInto(buf, sung, w.start + rnd() * 0.006, 0.85);
      }
    } else if (line.words.length > 0) {
      const spoken = await voice.speak(line.text, voiceFor(line));
      mixInto(buf, spoken, line.words[0]?.start ?? line.start, 0.9);
    }
    onProgress?.(i + 1, plan.lines.length);
  }
  return roomReverb(buf);
}

export async function writeMonoWav(file: string, samples: Float32Array) {
  await writeFile(file, encodeWav(samples, SR));
}
