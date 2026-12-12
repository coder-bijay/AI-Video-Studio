import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * A natural, free, offline Nepali voice: Piper (neural TTS) with the open ne_NP voice, driven by
 * our own Nepali pronunciation rules (scripts/piper_ne.py). One long-running Python process
 * serves every line, so the model loads once.
 */
export interface NaturalVoiceOptions {
  /** Path to the Piper .onnx voice (its .onnx.json must sit beside it). */
  model: string;
  /** Speaker for the narrator and the sung lines. */
  speaker: number;
  /** Three speakers for the children's chorus; defaults to three others. */
  chorusSpeakers?: number[];
  /** Phoneme length: above 1 is slower. Kids' songs sound best a little slow. */
  lengthScale?: number;
  /** How far sung words follow the tune, 0 (spoken) to 1 (fully tuned). Default 0.55. */
  melody?: number;
  /**
   * How a sung line meets the beat: 'line' (default) stretches the whole naturally spoken line
   * evenly over its bars, which keeps every word clear; 'word' stretches each word onto its own
   * beats and tune, which is more song-like but less clear with today's word timing.
   */
  fit?: 'line' | 'word';
  /**
   * Folder of ready-made takes, one WAV per line named by `piper_ne.py --take-key <line>` (a real
   * singer's recordings, or lines from another voice). A line with a take uses it instead of Piper.
   */
  takes?: string;
  python?: string;
  script?: string;
}

export interface NaturalResult {
  out: string;
  sampleRate: number;
  duration: number;
  phonemes: string;
  /** Each word's start and end in the file, seconds. */
  words: [number, number][];
}

export const PIPER_NE_SCRIPT = fileURLToPath(new URL('../../scripts/piper_ne.py', import.meta.url));

export class PiperNe {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private waiting: { resolve: (r: NaturalResult) => void; reject: (e: Error) => void }[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly o: NaturalVoiceOptions) {}

  private start() {
    if (this.proc) return this.proc;
    const p = spawn(
      this.o.python ?? 'python3',
      [this.o.script ?? PIPER_NE_SCRIPT, this.o.model, ...(this.o.takes ? [this.o.takes] : [])],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let stderr = '';
    p.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    p.stdout.on('data', (d: Buffer) => {
      this.buffer += d.toString();
      let nl = this.buffer.indexOf('\n');
      while (nl >= 0) {
        const line = this.buffer.slice(0, nl);
        this.buffer = this.buffer.slice(nl + 1);
        const w = this.waiting.shift();
        if (w) {
          try {
            w.resolve(JSON.parse(line) as NaturalResult);
          } catch (e) {
            w.reject(e instanceof Error ? e : new Error(String(e)));
          }
        }
        nl = this.buffer.indexOf('\n');
      }
    });
    p.on('exit', (code) => {
      this.proc = null;
      for (const w of this.waiting.splice(0))
        w.reject(new Error(`The Nepali voice stopped (exit ${String(code)}): ${stderr.trim()}`));
    });
    this.proc = p;
    return p;
  }

  /** Synthesize `text` with `speaker` into `out` (a WAV at the voice's own rate). */
  say(text: string, out: string, speaker: number, lengthScale?: number): Promise<NaturalResult> {
    const run = () =>
      new Promise<NaturalResult>((resolve, reject) => {
        const p = this.start();
        this.waiting.push({ resolve, reject });
        p.stdin.write(
          `${JSON.stringify({ text, out, speaker, lengthScale: lengthScale ?? this.o.lengthScale ?? 1.05 })}\n`,
        );
      });
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  close() {
    this.proc?.stdin.end();
    this.proc = null;
  }
}
