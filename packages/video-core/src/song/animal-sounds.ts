import { normalise, noise, SR } from './synth.js';

/**
 * Original, synthesized animal calls for kids songs: a friendly bark, a cow's moo, an elephant's
 * trumpet and a soft tiger growl. Each is a gliding voice (a band-limited sawtooth plus breath)
 * shaped by moving vowel formants, made here in code: no recordings are used.
 */

export type AnimalSound = 'BARK' | 'MOO' | 'TRUMPET' | 'ROAR';

/** RBJ band-pass biquad (constant 0 dB peak gain). */
class Formant {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private b0 = 0;
  private a1 = 0;
  private a2 = 0;
  set(freq: number, q: number) {
    const w = (2 * Math.PI * Math.min(freq, SR * 0.45)) / SR;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b0 * x - this.b0 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** Key points over time: [t, value]; values between them ease smoothly. */
type Curve = [number, number][];
function at(curve: Curve, t: number): number {
  const first = curve[0];
  if (!first || t <= first[0]) return first?.[1] ?? 0;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1];
    const b = curve[i];
    if (a && b && t <= b[0]) {
      const x = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * x * x * (3 - 2 * x);
    }
  }
  return curve[curve.length - 1]?.[1] ?? 0;
}

interface VoiceShape {
  dur: number;
  pitch: Curve;
  formants: [Curve, Curve, Curve];
  q: [number, number, number];
  /** Breath noise mixed into the source, 0..1. */
  breath: number;
  /** Fast pitch jitter for a rough, growly voice, 0..1. */
  rough?: number;
  vibrato?: number;
  attack: number;
  release: number;
  /** Extra loudness shape over time, 0..1. */
  level?: Curve;
}

function formantVoice(v: VoiceShape, seed: number): Float32Array {
  const len = Math.round(v.dur * SR);
  const out = new Float32Array(len);
  const f = [new Formant(), new Formant(), new Formant()] as const;
  const rnd = noise(seed);
  let phase = 0;
  let jitter = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    if (i % 64 === 0) jitter += (rnd() - jitter) * 0.5;
    const f0 =
      at(v.pitch, t) *
      (1 + (v.vibrato ?? 0) * Math.sin(2 * Math.PI * 5.5 * t)) *
      (1 + (v.rough ?? 0) * 0.12 * jitter);
    phase += (2 * Math.PI * f0) / SR;
    let src = 0;
    const top = Math.min(60, Math.floor(7000 / f0));
    for (let h = 1; h <= top; h++) src += Math.sin(h * phase) / h;
    // Rough voices pulse in amplitude (vocal fry), breathy ones carry noise.
    if (v.rough) src *= 1 - v.rough * 0.45 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 28 * t));
    src += rnd() * v.breath * 1.4;
    if (i % 32 === 0)
      for (let k = 0; k < 3; k++) f[k]?.set(at(v.formants[k] ?? [[0, 1000]], t), v.q[k] ?? 8);
    const env =
      Math.min(1, t / v.attack) *
      Math.min(1, Math.max(0, (v.dur - t) / v.release)) *
      (v.level ? at(v.level, t) : 1);
    out[i] = (f[0].run(src) + 0.75 * f[1].run(src) + 0.3 * f[2].run(src)) * env;
  }
  return normalise(out, 0.8);
}

/** A friendly "woof-woof": two short barks. */
export function bark(seed = 1, pitch = 1): Float32Array {
  const one = (s: number, p: number) =>
    formantVoice(
      {
        dur: 0.24,
        pitch: [
          [0, 380 * p],
          [0.05, 520 * p],
          [0.24, 300 * p],
        ],
        formants: [
          [
            [0, 500],
            [0.06, 800],
            [0.24, 450],
          ],
          [
            [0, 1100],
            [0.06, 1350],
            [0.24, 900],
          ],
          [[0, 2600]],
        ],
        q: [4, 6, 8],
        breath: 0.35,
        rough: 0.4,
        attack: 0.006,
        release: 0.09,
      },
      s,
    );
  const a = one(seed, pitch);
  const b = one(seed + 1, pitch * 1.06);
  const gap = Math.round(0.34 * SR);
  const out = new Float32Array(gap + b.length);
  out.set(a);
  for (let i = 0; i < b.length; i++) out[gap + i] = (out[gap + i] ?? 0) + (b[i] ?? 0);
  return normalise(out, 0.8);
}

/** A cow's long, low "mmm-baa": hummed, opening up, closing again. */
export function moo(seed = 1, pitch = 1): Float32Array {
  return formantVoice(
    {
      dur: 1.5,
      pitch: [
        [0, 105 * pitch],
        [0.35, 135 * pitch],
        [1.0, 128 * pitch],
        [1.5, 92 * pitch],
      ],
      formants: [
        [
          [0, 280],
          [0.3, 320],
          [0.55, 700],
          [1.1, 650],
          [1.5, 380],
        ],
        [
          [0, 800],
          [0.3, 850],
          [0.55, 1150],
          [1.1, 1050],
          [1.5, 800],
        ],
        [[0, 2400]],
      ],
      q: [5, 7, 9],
      breath: 0.12,
      rough: 0.15,
      vibrato: 0.01,
      attack: 0.08,
      release: 0.35,
      level: [
        [0, 0.55],
        [0.3, 0.7],
        [0.6, 1],
        [1.5, 0.8],
      ],
    },
    seed,
  );
}

/** An elephant's bright, brassy trumpet call. */
export function trumpet(seed = 1, pitch = 1): Float32Array {
  return formantVoice(
    {
      dur: 1.05,
      pitch: [
        [0, 330 * pitch],
        [0.12, 620 * pitch],
        [0.75, 700 * pitch],
        [1.05, 520 * pitch],
      ],
      formants: [
        [
          [0, 900],
          [0.15, 1400],
          [1.05, 1200],
        ],
        [
          [0, 1800],
          [0.15, 2500],
          [1.05, 2200],
        ],
        [[0, 3600]],
      ],
      q: [3, 4, 6],
      breath: 0.3,
      rough: 0.55,
      vibrato: 0.025,
      attack: 0.03,
      release: 0.25,
    },
    seed,
  );
}

/** A soft, kid-friendly tiger growl ("grrr-aow"), low and rumbling. */
export function roar(seed = 1, pitch = 1): Float32Array {
  return formantVoice(
    {
      dur: 1.2,
      pitch: [
        [0, 85 * pitch],
        [0.45, 120 * pitch],
        [0.8, 150 * pitch],
        [1.2, 90 * pitch],
      ],
      formants: [
        [
          [0, 400],
          [0.5, 450],
          [0.8, 750],
          [1.2, 500],
        ],
        [
          [0, 900],
          [0.5, 950],
          [0.8, 1250],
          [1.2, 900],
        ],
        [[0, 2500]],
      ],
      q: [3, 5, 7],
      breath: 0.55,
      rough: 0.9,
      attack: 0.06,
      release: 0.3,
    },
    seed,
  );
}

export function animalSound(kind: AnimalSound, seed = 1, pitch = 1): Float32Array {
  switch (kind) {
    case 'BARK':
      return bark(seed, pitch);
    case 'MOO':
      return moo(seed, pitch);
    case 'TRUMPET':
      return trumpet(seed, pitch);
    case 'ROAR':
      return roar(seed, pitch);
  }
}
