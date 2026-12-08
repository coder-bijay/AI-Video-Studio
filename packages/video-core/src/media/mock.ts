import { createHash } from 'node:crypto';
import { encodePng } from './png.js';
import type { ImageAdapter, ImageInput, SynthesisInput, Voice, VoiceAdapter } from './types.js';
import { estimateSpeechSeconds, synthWav } from './wav.js';

const seedOf = (s: string) => createHash('sha256').update(s).digest().readUInt32BE(0);

export const MOCK_VOICES: Voice[] = [
  {
    id: 'mock-narrator',
    name: 'Narrator (mock)',
    languages: ['en', 'ne'],
    description: 'Calm, even pace',
  },
  {
    id: 'mock-bright',
    name: 'Bright (mock)',
    languages: ['en', 'ne'],
    description: 'Upbeat, for short facts',
  },
];

/** Deterministic, offline voice: a tone with the right length, timed per character. */
export class MockVoiceAdapter implements VoiceAdapter {
  readonly provider = 'mock';
  readonly model = 'mock-tts-1';

  listVoices(): Promise<Voice[]> {
    return Promise.resolve(MOCK_VOICES);
  }

  synthesize(input: SynthesisInput) {
    const durationSec = estimateSpeechSeconds(input.text, input.speed);
    const characters = Array.from(input.text);
    const step = (durationSec - 0.4) / Math.max(1, characters.length);
    return Promise.resolve({
      audio: synthWav(durationSec, seedOf(input.voiceId)),
      mimeType: 'audio/wav',
      extension: 'wav',
      durationSec,
      alignment: {
        characters,
        starts: characters.map((_, i) => Math.round(i * step * 1000) / 1000),
        ends: characters.map((_, i) => Math.round((i + 1) * step * 1000) / 1000),
      },
    });
  }
}

/** Deterministic, offline image: a soft two-colour gradient picked from the prompt. */
export class MockImageAdapter implements ImageAdapter {
  readonly provider = 'mock';
  readonly model = 'mock-image-1';

  generate(input: ImageInput) {
    // Mock frames are generated small; the renderer scales them to the output size.
    const scale = Math.min(1, 360 / input.width);
    const width = Math.max(8, Math.round(input.width * scale));
    const height = Math.max(8, Math.round(input.height * scale));
    const seed = seedOf(input.prompt);
    const hue = (n: number) => [
      (seed >>> n) & 0xff,
      (seed >>> (n + 8)) & 0xff,
      (seed >>> (n + 16)) & 0xff,
    ];
    const a = hue(0).map((v) => 40 + (v % 140));
    const b = hue(8).map((v) => 90 + (v % 150));
    const image = encodePng(width, height, (x, y) => {
      const t = (y / height) * 0.8 + (x / width) * 0.2;
      return [0, 1, 2].map((i) => Math.round((a[i] ?? 0) * (1 - t) + (b[i] ?? 0) * t)) as [
        number,
        number,
        number,
      ];
    });
    return Promise.resolve({ image, mimeType: 'image/png', extension: 'png', width, height });
  }
}
