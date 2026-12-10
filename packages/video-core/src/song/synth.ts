import type { Chord, SongPlan } from './plan.js';

/**
 * Original instruments made from maths: a plucked ukulele (Karplus–Strong), a xylophone lead,
 * claps, a soft kick, bass, bells and a cat's "meow". Nothing is sampled from anyone, so every
 * song's backing is ours to publish. Mono floats at 48 kHz; deterministic (seeded noise).
 */

export const SR = 48000;
export const midiHz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** Small seeded noise source, so the same plan always renders the same audio. */
export function noise(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** RBJ band-pass biquad (constant 0 dB peak gain). */
class BandPass {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private b0 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  constructor(freq: number, q: number) {
    this.set(freq, q);
  }
  set(freq: number, q: number) {
    const w = (2 * Math.PI * Math.min(freq, SR * 0.45)) / SR;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const add = (buf: Float32Array, i: number, v: number) => {
  if (i >= 0 && i < buf.length) buf[i] = (buf[i] ?? 0) + v;
};

/** A plucked string: a noise burst circulating in a short delay line, losing its brightness. */
export function pluck(
  buf: Float32Array,
  at: number,
  freq: number,
  dur: number,
  gain: number,
  seed: number,
) {
  const n = Math.max(2, Math.round(SR / freq));
  const line = new Float32Array(n);
  const rnd = noise(seed);
  // Soft pick: the burst is smoothed twice, so the attack is a pluck rather than a click.
  let lp = 0;
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < n; i++) {
      lp += 0.45 * ((pass === 0 ? rnd() : (line[i] ?? 0)) - lp);
      line[i] = lp;
    }
  const start = Math.round(at * SR);
  const len = Math.round(dur * SR);
  const release = Math.round(0.04 * SR);
  let p = 0;
  for (let i = 0; i < len; i++) {
    const a = line[p] ?? 0;
    const b = line[(p + 1) % n] ?? 0;
    line[p] = 0.5 * (a + b) * 0.9965;
    const fade = (i > len - release ? (len - i) / release : 1) * Math.min(1, i / 48);
    add(buf, start + i, a * gain * fade);
    p = (p + 1) % n;
  }
}

/** A wooden bar struck once: a sine with a quiet, inharmonic overtone, fading fast. */
export function xylo(buf: Float32Array, at: number, freq: number, gain: number, decay = 7) {
  const start = Math.round(at * SR);
  const len = Math.round(0.9 * SR);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t * 500) * Math.exp(-decay * t);
    const v =
      Math.sin(2 * Math.PI * freq * t) +
      0.3 * Math.exp(-20 * t) * Math.sin(2 * Math.PI * freq * 3.93 * t);
    add(buf, start + i, v * env * gain);
  }
}

/** Bell: three partials ringing out. */
export function bell(buf: Float32Array, at: number, freq: number, gain: number) {
  const start = Math.round(at * SR);
  const len = Math.round(1.6 * SR);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t * 800) * Math.exp(-2.5 * t);
    const v =
      Math.sin(2 * Math.PI * freq * t) +
      0.5 * Math.sin(2 * Math.PI * freq * 2.76 * t) +
      0.25 * Math.sin(2 * Math.PI * freq * 5.4 * t);
    add(buf, start + i, v * env * gain);
  }
}

/** A hand clap: three quick bursts of band-passed noise and a short tail. */
export function clap(buf: Float32Array, at: number, gain: number, seed: number) {
  const bp = new BandPass(1300, 1.4);
  const rnd = noise(seed);
  const start = Math.round(at * SR);
  const len = Math.round(0.18 * SR);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const burst = t < 0.03 ? Math.exp(-((t * 1000) % 10) / 2.2) : Math.exp(-(t - 0.03) * 28);
    add(buf, start + i, bp.run(rnd()) * burst * gain * 2.2);
  }
}

/** A soft wooden flute (like a bansuri): a breathy sine with a little vibrato. */
export function flute(
  buf: Float32Array,
  at: number,
  freq: number,
  dur: number,
  gain: number,
  seed: number,
) {
  const start = Math.round(at * SR);
  const len = Math.round(dur * SR);
  const rnd = noise(seed);
  const bp = new BandPass(freq * 2, 3);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const vib = t > 0.12 ? 0.006 * Math.sin(2 * Math.PI * 5.2 * t) : 0;
    phase += (2 * Math.PI * freq * (1 + vib)) / SR;
    const env =
      Math.min(1, t / 0.045) *
      Math.min(1, (len - i) / (0.06 * SR)) *
      (0.85 + 0.15 * Math.exp(-4 * t));
    const v = Math.sin(phase) + 0.18 * Math.sin(2 * phase) + 0.06 * Math.sin(3 * phase);
    add(buf, start + i, (v + bp.run(rnd()) * 0.5) * env * gain);
  }
}

/** A hand drum (madal-like): a pitched skin with a quick slap of noise. */
export function tom(buf: Float32Array, at: number, freq: number, gain: number, seed: number) {
  const start = Math.round(at * SR);
  const len = Math.round(0.4 * SR);
  const rnd = noise(seed);
  const bp = new BandPass(freq * 4, 2);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * freq * (1 + 0.6 * Math.exp(-40 * t))) / SR;
    const v = Math.sin(phase) * Math.exp(-11 * t) + bp.run(rnd()) * Math.exp(-60 * t) * 0.8;
    add(buf, start + i, v * gain);
  }
}

/** A shaker: a short hiss of bright noise. */
export function shaker(buf: Float32Array, at: number, gain: number, seed: number) {
  const start = Math.round(at * SR);
  const len = Math.round(0.07 * SR);
  const rnd = noise(seed);
  const bp = new BandPass(6500, 1.2);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    add(buf, start + i, bp.run(rnd()) * Math.min(1, t / 0.008) * Math.exp(-50 * t) * gain);
  }
}

export function kick(buf: Float32Array, at: number, gain: number) {
  const start = Math.round(at * SR);
  const len = Math.round(0.35 * SR);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (48 + 90 * Math.exp(-35 * t))) / SR;
    add(buf, start + i, Math.sin(phase) * Math.exp(-9 * t) * gain);
  }
}

export function bass(buf: Float32Array, at: number, freq: number, dur: number, gain: number) {
  const start = Math.round(at * SR);
  const len = Math.round(dur * SR);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t * 200) * Math.exp(-2.2 * t) * Math.min(1, (len - i) / (0.03 * SR));
    const v = Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(4 * Math.PI * freq * t);
    add(buf, start + i, v * env * gain);
  }
}

/** A kitten's "mi-aa-u": a gliding voice through moving vowel formants. Original, made here. */
export function meow(seed = 1, pitch = 1): Float32Array {
  const dur = 0.78;
  const len = Math.round(dur * SR);
  const out = new Float32Array(len);
  // Formant targets (F1, F2, F3) through m → i → a → u.
  const keys: [number, number, number, number][] = [
    [0, 300, 1300, 2600],
    [0.12, 320, 2200, 3000],
    [0.3, 820, 1350, 2700],
    [0.55, 800, 1250, 2600],
    [0.78, 380, 850, 2400],
  ];
  const at = (t: number, k: 1 | 2 | 3) => {
    for (let i = 1; i < keys.length; i++) {
      const a = keys[i - 1];
      const b = keys[i];
      if (a && b && t <= b[0]) {
        const x = (t - a[0]) / (b[0] - a[0]);
        const s = x * x * (3 - 2 * x);
        return a[k] + (b[k] - a[k]) * s;
      }
    }
    return keys[keys.length - 1]?.[k] ?? 1000;
  };
  const f1 = new BandPass(300, 6);
  const f2 = new BandPass(1300, 9);
  const f3 = new BandPass(2600, 10);
  const rnd = noise(seed);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const glide =
      t < 0.26 ? 520 + 260 * Math.sin(((t / 0.26) * Math.PI) / 2) : 780 - 300 * ((t - 0.26) / 0.52);
    const f0 = glide * pitch * (1 + 0.015 * Math.sin(2 * Math.PI * 6 * t));
    phase += (2 * Math.PI * f0) / SR;
    // Band-limited sawtooth: harmonics up to 7 kHz.
    let src = 0;
    const top = Math.floor(7000 / f0);
    for (let h = 1; h <= top; h++) src += Math.sin(h * phase) / h;
    src += rnd() * 0.04;
    if (i % 32 === 0) {
      f1.set(at(t, 1), 6);
      f2.set(at(t, 2), 9);
      f3.set(at(t, 3), 10);
    }
    const nasal = t < 0.1 ? 0.35 + 6.5 * t : 1;
    const env = Math.min(1, t / 0.04) * Math.min(1, (dur - t) / 0.16) * nasal;
    out[i] = (f1.run(src) + 0.8 * f2.run(src) + 0.35 * f3.run(src)) * env;
  }
  return normalise(out, 0.8);
}

export function normalise(buf: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (const v of buf) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < buf.length; i++) buf[i] = ((buf[i] ?? 0) / m) * peak;
  return buf;
}

/** Ukulele voicings (re-entrant G C E A tuning) and bass roots. */
const UKE: Record<Chord, number[]> = {
  C: [67, 60, 64, 72],
  F: [69, 60, 65, 69],
  G: [67, 62, 67, 71],
  Am: [69, 60, 64, 69],
};
const ROOT: Record<Chord, number> = { C: 36, F: 41, G: 43, Am: 45 };
// Island strum on eighths, split into the two halves of a bar: D - D U | - U D U.
const STRUM: [number, 'D' | 'U'][][] = [
  [
    [0, 'D'],
    [2, 'D'],
    [3, 'U'],
  ],
  [
    [1, 'U'],
    [2, 'D'],
    [3, 'U'],
  ],
];

/**
 * The full backing track for a song plan, on one bar grid from the start: ukulele strums, bass
 * and kick throughout; claps on 2 and 4 and a xylophone doubling the tune while singing; a ticking
 * countdown in the answer pauses; bells at each new section. Exactly `plan.total` seconds long.
 */
export type MusicStyle = 'playful' | 'farm' | 'jungle' | 'mountain';

/**
 * The band for each style. playful: ukulele, claps and xylophone. farm: ukulele, shaker,
 * claps and a flute on the tune. jungle: hand drums and a warm marimba on the tune. mountain:
 * a slower, airy flute over soft drums and high chimes.
 */
export function renderBacking(plan: SongPlan, style: MusicStyle = 'playful'): Float32Array {
  const buf = new Float32Array(Math.ceil(plan.total * SR) + SR);
  const { beat } = plan;
  const half = beat * 2;
  const eighth = beat / 2;
  let seed = 7;
  const sectionStarts = new Set(plan.sections.map((s) => s.start));
  for (const line of plan.lines) {
    const sung = line.kind === 'SUNG';
    const quiet = line.kind === 'SPOKEN' || line.kind === 'CALL' || line.kind === 'RESPONSE';
    const strumGain = sung ? 0.11 : quiet ? 0.06 : 0.1;
    if (sectionStarts.has(line.start)) {
      bell(buf, line.start, midiHz(84), 0.07);
      bell(buf, line.start + eighth, midiHz(91), 0.05);
    }
    for (let h = 0; h < line.halves; h++) {
      const chord = line.chords[h] ?? 'C';
      const t0 = line.start + h * half;
      // Which half of the bar this is, counted from the start of the song.
      const second = Math.round(t0 / half) % 2 === 1;
      for (const [slot, dir] of STRUM[second ? 1 : 0] ?? []) {
        const notes = dir === 'D' ? UKE[chord] : [...UKE[chord]].reverse();
        const g = dir === 'D' ? strumGain : strumGain * 0.6;
        notes.forEach((m, k) => {
          pluck(buf, t0 + slot * eighth + k * 0.011, midiHz(m), eighth * 2.2, g, seed++);
        });
      }
      if (line.kind !== 'WAIT') {
        kick(buf, t0, quiet ? 0.15 : second ? 0.24 : 0.32);
        bass(buf, t0, midiHz(ROOT[chord]), beat * 1.8, quiet ? 0.11 : 0.19);
      }
      const groove = sung || line.kind === 'INSTRUMENTAL';
      if (groove && (style === 'playful' || style === 'farm')) clap(buf, t0 + beat, 0.22, seed++);
      if (style === 'farm' && line.kind !== 'WAIT')
        for (let k = 0; k < 4; k++) shaker(buf, t0 + k * eighth, k % 2 ? 0.05 : 0.09, seed++);
      if (style === 'jungle' && line.kind !== 'WAIT') {
        // Madal-style pattern: low on 1, high on the "and", low-high on 2.
        const g = groove ? 1 : 0.55;
        tom(buf, t0, 98, 0.26 * g, seed++);
        tom(buf, t0 + eighth, 196, 0.14 * g, seed++);
        tom(buf, t0 + beat, 147, 0.2 * g, seed++);
        tom(buf, t0 + beat + eighth, 220, 0.12 * g, seed++);
      }
      if (style === 'mountain' && line.kind !== 'WAIT') {
        tom(buf, t0, 82, groove ? 0.2 : 0.12, seed++);
        if (groove && !second) bell(buf, t0 + beat, midiHz(96), 0.025);
      }
      if (line.kind === 'WAIT')
        for (let k = 0; k < 2; k++)
          xylo(buf, t0 + k * beat, midiHz(second && k === 1 ? 84 : 79), 0.12, 14);
    }
    if (sung)
      for (const w of line.words)
        w.syllables.forEach((s, k) => {
          const note = (w.note ?? 60) + 12;
          const next = w.syllables[k + 1] ?? w.end;
          if (style === 'farm' || style === 'mountain')
            flute(
              buf,
              s,
              midiHz(note),
              Math.max(0.12, Math.min(0.6, next - s)),
              style === 'mountain' ? 0.075 : 0.06,
              seed++,
            );
          else if (style === 'jungle') xylo(buf, s, midiHz(note - 12), 0.13, 4);
          else xylo(buf, s, midiHz(note), 0.09);
        });
    if (line.kind === 'INSTRUMENTAL') {
      // The tune's hook on the xylophone while nobody sings.
      const motif = [72, 69, 72, 69, 67, 69, 64, 67];
      for (let h = 0; h < line.halves; h++)
        for (let k = 0; k < 4; k++) {
          const m = motif[((Math.round((line.start + h * half) / half) % 2) * 4 + k) % 8] ?? 72;
          if (k % 2 === 0 || h % 2 === 1)
            xylo(buf, line.start + h * half + k * eighth, midiHz(m + 12), 0.1);
        }
    }
  }
  const out = buf.subarray(0, Math.round(plan.total * SR));
  // A warm low-pass (about 7 kHz), then a gentle soft clip so stacked notes never distort.
  let y = 0;
  const k = 1 - Math.exp((-2 * Math.PI * 7000) / SR);
  for (let i = 0; i < out.length; i++) {
    y += k * ((out[i] ?? 0) - y);
    out[i] = Math.tanh(y * 1.1) * 0.9;
  }
  return out;
}

/**
 * A nursery music bed for any length, for narrated videos: ukulele strums, bass and a soft kick
 * over C · G · Am · F, faded in and out. Stereo-ready mono at 48 kHz.
 */
export function nurseryBed(duration: number, bpm: number): Float32Array {
  const beat = 60 / Math.min(160, Math.max(70, bpm));
  const bar = beat * 4;
  const bars = Math.max(1, Math.ceil(duration / bar));
  const progression: Chord[] = ['C', 'G', 'Am', 'F'];
  const plan: SongPlan = {
    bpm,
    beat,
    bar,
    total: bars * bar,
    sections: [],
    lines: Array.from({ length: bars }, (_, i) => ({
      kind: 'SPOKEN' as const,
      section: 'bed',
      text: '',
      start: i * bar,
      end: (i + 1) * bar,
      halves: 2,
      chords: [progression[i % 4] ?? 'C', progression[i % 4] ?? 'C'],
      words: [],
    })),
  };
  const full = renderBacking(plan);
  const len = Math.round(duration * SR);
  const out = new Float32Array(len);
  const fadeIn = Math.min(SR, len / 4);
  const fadeOut = Math.min(2 * SR, len / 4);
  for (let i = 0; i < len; i++)
    out[i] = (full[i] ?? 0) * 1.6 * Math.min(1, i / fadeIn, (len - i) / fadeOut);
  return out;
}
