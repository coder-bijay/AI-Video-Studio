import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SynthesisInput, Voice, VoiceAdapter } from './types.js';
import { MediaProviderError } from './types.js';
import { wavDuration } from './wav.js';

/** Free, offline voices. Clear but robotic: ElevenLabs replaces them once its key is set. */
export const ESPEAK_VOICES: (Voice & { variant: string })[] = [
  {
    id: 'espeak-f',
    name: 'Basic voice, female',
    languages: ['en', 'ne'],
    description: 'Free offline voice (robotic). Add an ElevenLabs key for natural voices.',
    variant: 'f3',
  },
  {
    id: 'espeak-m',
    name: 'Basic voice, male',
    languages: ['en', 'ne'],
    description: 'Free offline voice (robotic). Add an ElevenLabs key for natural voices.',
    variant: 'm3',
  },
];

const LANGUAGE: Record<string, string> = { en: 'en-us', ne: 'ne' };

export interface EspeakOptions {
  binary?: string;
  timeoutMs?: number;
  run?: (bin: string, args: string[], stdin: string, timeoutMs: number) => Promise<void>;
}

/** Runs espeak-ng without a shell; the text goes in on stdin, never as an argument. */
function runEspeak(bin: string, args: string[], stdin: string, timeoutMs: number) {
  return new Promise<void>((resolve, reject) => {
    const child = execFile(bin, args, { timeout: timeoutMs }, (err) => {
      if (err) reject(err instanceof Error ? err : new Error('espeak-ng failed'));
      else resolve();
    });
    child.stdin?.end(stdin);
  });
}

/** Text-to-speech with espeak-ng (installed in the video worker image). */
export class EspeakVoiceAdapter implements VoiceAdapter {
  readonly provider = 'espeak';
  readonly model = 'espeak-ng';

  constructor(private readonly opts: EspeakOptions = {}) {}

  listVoices(): Promise<Voice[]> {
    return Promise.resolve(
      ESPEAK_VOICES.map(({ id, name, languages, description }) => ({
        id,
        name,
        languages,
        description,
      })),
    );
  }

  async synthesize(input: SynthesisInput) {
    // A voice chosen with another provider falls back to the first basic voice.
    const voice = ESPEAK_VOICES.find((v) => v.id === input.voiceId) ?? ESPEAK_VOICES[0];
    const language = LANGUAGE[input.language] ?? 'en-us';
    const wpm = Math.round(165 * Math.min(1.2, Math.max(0.7, input.speed)));
    const dir = await mkdtemp(join(tmpdir(), 'uvs-tts-'));
    const out = join(dir, 'voice.wav');
    try {
      await (this.opts.run ?? runEspeak)(
        this.opts.binary ?? 'espeak-ng',
        ['-v', `${language}+${voice?.variant ?? 'f3'}`, '-s', String(wpm), '-w', out, '--stdin'],
        input.text,
        this.opts.timeoutMs ?? 60_000,
      );
      const audio = new Uint8Array(await readFile(out));
      const durationSec = wavDuration(audio);
      if (!durationSec) throw new MediaProviderError('The basic voice produced no audio', false);
      return { audio, mimeType: 'audio/wav', extension: 'wav', durationSec, alignment: null };
    } catch (err) {
      if (err instanceof MediaProviderError) throw err;
      throw new MediaProviderError('The basic voice (espeak-ng) is not available', false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
