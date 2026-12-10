import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav } from '../media/wav.js';
import { ffmpeg } from '../render/ffmpeg.js';
import type { Chord, SongPlan } from './plan.js';
import { type MusicStyle, SR } from './synth.js';

/**
 * The same original backing arrangement as `renderBacking` (chords, strum, bass, the tune
 * doubled, countdown ticks, section bells), written as MIDI and played on recorded instruments
 * from a General MIDI SoundFont with FluidSynth. The music stays our own; only the instrument
 * sounds come from the SoundFont (for example FluidR3_GM, MIT licence).
 */

interface Ev {
  t: number;
  /** Order at the same tick: note-offs before note-ons. */
  o: number;
  bytes: number[];
}

const TPS = 1920; // ticks per second: 960 per quarter at 120 BPM (500,000 µs per quarter)

/** Guitar voicings (low to high) and bass roots for each chord. */
const GUITAR: Record<Chord, number[]> = {
  C: [48, 52, 55, 60, 64],
  F: [53, 57, 60, 65, 69],
  G: [43, 47, 50, 55, 59, 67],
  Am: [45, 52, 57, 60, 64],
};
const ROOT: Record<Chord, number> = { C: 36, F: 41, G: 43, Am: 45 };
const FIFTH: Record<Chord, number> = { C: 43, F: 36, G: 38, Am: 40 };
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

/** General MIDI programs per style: rhythm, lead (doubles the tune), pad (or -1 for none). */
const BAND: Record<MusicStyle, { rhythm: number; lead: number; pad: number; leadOctave: number }> =
  {
    playful: { rhythm: 24, lead: 13, pad: -1, leadOctave: 12 },
    farm: { rhythm: 25, lead: 73, pad: -1, leadOctave: 12 },
    jungle: { rhythm: 24, lead: 12, pad: -1, leadOctave: 0 },
    mountain: { rhythm: 24, lead: 75, pad: 48, leadOctave: 12 },
  };

const CH = { rhythm: 0, bass: 1, lead: 2, pad: 3, bells: 4, drums: 9 };

export function backingMidi(plan: SongPlan, style: MusicStyle = 'playful'): Uint8Array {
  const band = BAND[style];
  const ev: Ev[] = [];
  const tick = (sec: number) => Math.max(0, Math.round(sec * TPS));
  const note = (ch: number, at: number, dur: number, n: number, vel: number) => {
    const v = Math.max(1, Math.min(127, Math.round(vel)));
    ev.push({ t: tick(at), o: 1, bytes: [0x90 | ch, n & 127, v] });
    ev.push({ t: tick(at + Math.max(0.03, dur)), o: 0, bytes: [0x80 | ch, n & 127, 0] });
  };
  const drum = (at: number, n: number, vel: number) => {
    note(CH.drums, at, 0.1, n, vel);
  };
  // Programs and channel volumes.
  const setup: [number, number, number][] = [
    [CH.rhythm, band.rhythm, 88],
    [CH.bass, 32, 100],
    [CH.lead, band.lead, 72],
    [CH.bells, 9, 70],
  ];
  if (band.pad >= 0) setup.push([CH.pad, band.pad, 58]);
  for (const [ch, prog, vol] of setup) {
    ev.push({ t: 0, o: -1, bytes: [0xc0 | ch, prog] });
    ev.push({ t: 0, o: -1, bytes: [0xb0 | ch, 7, vol] });
    ev.push({ t: 0, o: -1, bytes: [0xb0 | ch, 91, 50] }); // reverb send
  }
  ev.push({ t: 0, o: -1, bytes: [0xb0 | CH.drums, 7, 96] });
  ev.push({ t: 0, o: -1, bytes: [0xb0 | CH.drums, 91, 30] });

  const { beat } = plan;
  const half = beat * 2;
  const eighth = beat / 2;
  const sectionStarts = new Set(plan.sections.map((s) => s.start));
  for (const line of plan.lines) {
    const sung = line.kind === 'SUNG';
    const quiet = line.kind === 'SPOKEN' || line.kind === 'CALL' || line.kind === 'RESPONSE';
    const groove = sung || line.kind === 'INSTRUMENTAL';
    const strumVel = sung ? 72 : quiet ? 46 : 64;
    if (sectionStarts.has(line.start)) {
      note(CH.bells, line.start, 1.2, 84, 80);
      note(CH.bells, line.start + eighth, 1.2, 91, 64);
    }
    for (let h = 0; h < line.halves; h++) {
      const chord = line.chords[h] ?? 'C';
      const t0 = line.start + h * half;
      const second = Math.round(t0 / half) % 2 === 1;
      if (line.kind !== 'WAIT') {
        for (const [slot, dir] of STRUM[second ? 1 : 0] ?? []) {
          const notes = dir === 'D' ? GUITAR[chord] : [...GUITAR[chord]].reverse().slice(0, 4);
          notes.forEach((m, k) => {
            note(
              CH.rhythm,
              t0 + slot * eighth + k * 0.012,
              eighth * 1.9,
              m,
              dir === 'D' ? strumVel : strumVel * 0.7,
            );
          });
        }
        note(CH.bass, t0, beat * 0.95, ROOT[chord], quiet ? 70 : 92);
        note(CH.bass, t0 + beat, beat * 0.9, FIFTH[chord], quiet ? 58 : 80);
        if (band.pad >= 0)
          for (const m of GUITAR[chord].slice(-3)) note(CH.pad, t0, half * 0.98, m, 52);
        // Drums for the style.
        drum(t0, 36, quiet ? 60 : second ? 80 : 96);
        if (style === 'playful' || style === 'farm') {
          if (groove) drum(t0 + beat, 39, 70);
          for (let k = 0; k < 4; k++)
            drum(
              t0 + k * eighth,
              style === 'farm' ? 70 : 42,
              (k % 2 ? 40 : 58) * (groove ? 1 : 0.7),
            );
        } else if (style === 'jungle') {
          const g = groove ? 1 : 0.6;
          drum(t0, 64, 90 * g);
          drum(t0 + eighth, 62, 60 * g);
          drum(t0 + beat, 63, 80 * g);
          drum(t0 + beat + eighth, 60, 62 * g);
          if (groove) drum(t0 + beat + eighth * 1.5, 61, 50);
        } else {
          drum(t0, 41, groove ? 70 : 48);
          if (groove && !second) drum(t0 + beat, 53, 40);
        }
      } else {
        // The answer pause: a soft ticking countdown on the bells.
        for (let k = 0; k < 2; k++)
          note(CH.bells, t0 + k * beat, 0.4, second && k === 1 ? 84 : 79, 70);
      }
    }
    if (sung)
      for (const w of line.words)
        w.syllables.forEach((s, k) => {
          const next = w.syllables[k + 1] ?? w.end;
          note(
            CH.lead,
            s,
            Math.max(0.1, Math.min(0.7, next - s)),
            (w.note ?? 64) + band.leadOctave,
            78,
          );
        });
    if (line.kind === 'INSTRUMENTAL') {
      const motif = [72, 69, 72, 69, 67, 69, 64, 67];
      for (let h = 0; h < line.halves; h++)
        for (let k = 0; k < 4; k++) {
          const m = motif[((Math.round((line.start + h * half) / half) % 2) * 4 + k) % 8] ?? 72;
          if (k % 2 === 0 || h % 2 === 1)
            note(
              CH.lead,
              line.start + h * half + k * eighth,
              eighth * 0.95,
              m + band.leadOctave - 12,
              80,
            );
        }
    }
  }
  ev.sort((a, b) => a.t - b.t || a.o - b.o);
  const track: number[] = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20]; // tempo 500,000 µs
  let last = 0;
  for (const e of ev) {
    track.push(...vlq(e.t - last), ...e.bytes);
    last = e.t;
  }
  track.push(...vlq(tick(0.5)), 0xff, 0x2f, 0x00);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x03, 0xc0]; // format 0, 960 PPQ
  const len = track.length;
  return new Uint8Array([
    ...header,
    0x4d,
    0x54,
    0x72,
    0x6b,
    (len >>> 24) & 255,
    (len >>> 16) & 255,
    (len >>> 8) & 255,
    len & 255,
    ...track,
  ]);
}

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  let v = n >>> 7;
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return out;
}

/** Render the backing on a SoundFont: exactly `plan.total` seconds, 48 kHz mono, peak 0.9. */
export async function renderSoundfontBacking(
  plan: SongPlan,
  style: MusicStyle,
  soundfont: string,
  dir: string,
  opts: { binary?: string; signal?: AbortSignal } = {},
): Promise<Float32Array> {
  await mkdir(dir, { recursive: true });
  const mid = join(dir, 'backing.mid');
  const raw = join(dir, 'backing.sf.wav');
  const mono = join(dir, 'backing.sf.mono.wav');
  await writeFile(mid, backingMidi(plan, style));
  await new Promise<void>((resolve, reject) => {
    execFile(
      opts.binary ?? 'fluidsynth',
      ['-ni', '-q', '-g', '0.6', '-r', String(SR), '-F', raw, soundfont, mid],
      { timeout: 600_000, signal: opts.signal },
      (err) => {
        if (err) reject(err instanceof Error ? err : new Error('fluidsynth failed'));
        else resolve();
      },
    );
  });
  await ffmpeg(['-i', raw, '-ac', '1', '-ar', String(SR), mono], { signal: opts.signal });
  const src = decodeWav(new Uint8Array(await readFile(mono))).samples;
  const out = new Float32Array(Math.round(plan.total * SR));
  out.set(src.subarray(0, out.length));
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] = ((out[i] ?? 0) / peak) * 0.9;
  // Fade the very end so a ringing note does not stop abruptly.
  const fade = Math.min(out.length, Math.round(0.4 * SR));
  for (let i = 0; i < fade; i++) {
    const j = out.length - 1 - i;
    out[j] = (out[j] ?? 0) * (i / fade);
  }
  return out;
}
