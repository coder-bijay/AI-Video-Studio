import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { KIDS_IMAGE_STYLE, originalImagePrompt } from '@uvs/shared-types';
import { ESPEAK_VOICES, EspeakVoiceAdapter } from './espeak.js';
import { createMediaAdapters } from './factory.js';
import {
  drawIllustration,
  IllustrationImageAdapter,
  SUBJECT_BAND,
  subjectFor,
  subjectLayout,
  themeFor,
} from './illustration.js';
import { SAFE_AREA } from '../render/ass.js';
import { sniffMime } from './sniff.js';
import { synthWav, wavDuration } from './wav.js';

const hasEspeak = (() => {
  try {
    execFileSync('espeak-ng', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('EspeakVoiceAdapter', () => {
  it('passes the text on stdin with the language, variant and pace', async () => {
    const run = vi.fn(async (_bin: string, args: string[], _stdin: string, _ms: number) => {
      await writeFile(args[args.indexOf('-w') + 1] ?? '', synthWav(1.5));
    });
    const a = new EspeakVoiceAdapter({ run });
    const r = await a.synthesize({
      text: 'Hello; rm -rf / $(whoami)',
      voiceId: 'espeak-m',
      language: 'ne',
      speed: 1,
    });
    expect(r.mimeType).toBe('audio/wav');
    expect(r.durationSec).toBeCloseTo(1.5, 1);
    expect(r.alignment).toBeNull();
    const [bin, args, stdin] = run.mock.calls[0] ?? [];
    expect(bin).toBe('espeak-ng');
    expect(args).toEqual(expect.arrayContaining(['-v', 'ne+m3', '-s', '165', '--stdin']));
    expect(args?.join(' ')).not.toContain('whoami');
    expect(stdin).toBe('Hello; rm -rf / $(whoami)');
  });

  it('falls back to the first voice for a voice from another provider', async () => {
    const run = vi.fn(async (_b: string, args: string[]) => {
      await writeFile(args[args.indexOf('-w') + 1] ?? '', synthWav(1));
    });
    await new EspeakVoiceAdapter({ run }).synthesize({
      text: 'Hi',
      voiceId: 'elevenlabs-voice-id',
      language: 'en',
      speed: 2,
    });
    expect(run.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(['en-us+f3', '198']));
    expect((await new EspeakVoiceAdapter().listVoices()).map((v) => v.id)).toEqual(
      ESPEAK_VOICES.map((v) => v.id),
    );
  });

  it('reports a missing binary as a safe, permanent error', async () => {
    const a = new EspeakVoiceAdapter({ binary: '/nonexistent/espeak-ng' });
    await expect(
      a.synthesize({ text: 'Hi', voiceId: 'espeak-f', language: 'en', speed: 1 }),
    ).rejects.toMatchObject({ retryable: false, message: expect.stringMatching(/not available/) });
  });

  it.runIf(hasEspeak)('speaks English and Nepali with the real binary', async () => {
    for (const [language, text] of [
      ['en', 'A short sentence.'],
      ['ne', 'नमस्ते, यो छोटो वाक्य हो।'],
    ] as const) {
      const r = await new EspeakVoiceAdapter().synthesize({
        text,
        voiceId: 'espeak-f',
        language,
        speed: 1,
      });
      expect(wavDuration(r.audio)).toBeGreaterThan(0.5);
    }
  });
});

describe('IllustrationImageAdapter', () => {
  it('draws an original picture in-house, scaled down, the same for the same prompt and seed', async () => {
    const a = new IllustrationImageAdapter();
    const input = { prompt: 'A cat playing in the garden', width: 270, height: 480, seed: 7 };
    const r = await a.generate(input);
    expect(r).toMatchObject({ mimeType: 'image/png', extension: 'png', width: 270, height: 480 });
    // Large outputs are drawn at up to 960 px on the long side.
    expect(
      await a.generate({ ...input, width: 1920, height: 1080 }).then((x) => [x.width, x.height]),
    ).toEqual([960, 540]);
    expect(r.attribution).toBeUndefined();
    expect(r.sourceUrl).toBeUndefined();
    expect(sniffMime(r.image)).toBe('image/png');
    expect(Buffer.from((await a.generate(input)).image).equals(Buffer.from(r.image))).toBe(true);
    const other = await a.generate({ ...input, seed: 8 });
    expect(Buffer.from(other.image).equals(Buffer.from(r.image))).toBe(false);
  }, 30_000);

  it('picks the scene from the first word that names one', () => {
    expect(themeFor('A rocket flying past a planet')).toBe('space');
    expect(themeFor('Fish swimming in the ocean near a city')).toBe('sea');
    expect(themeFor('Snowy Himalaya mountains at dawn')).toBe('snow');
    expect(themeFor('Busy city street at sunset')).toBe('city');
  });

  it('draws the subject the scene is about, in its own setting (QA: parrots showed a city)', () => {
    expect(subjectFor('A colourful parrot in the canopy')).toBe('bird');
    expect(subjectFor('Parrots for children')).toBe('bird');
    expect(subjectFor('How bees make honey')).toBe('bee');
    expect(subjectFor('A red car racing')).toBe('car');
    expect(subjectFor('Calm sunset over hills')).toBeNull();
    // No setting named: the subject's own.
    expect(themeFor('A colourful parrot in the canopy')).toBe('forest');
    expect(themeFor('A turtle resting')).toBe('sea');
    // The kids' house look and the originality rule are not read as the scene.
    const kids = originalImagePrompt('A colourful parrot in the canopy', KIDS_IMAGE_STYLE);
    expect([themeFor(kids), subjectFor(kids)]).toEqual(['forest', 'bird']);
    // The subject changes the picture.
    const plain = drawIllustration('green hills', 64, 96, 1);
    const withBird = drawIllustration('green hills with a parrot', 64, 96, 1);
    expect(Buffer.from(plain).equals(Buffer.from(withBird))).toBe(false);
  });

  it('keeps one colour for a character across scenes (QA: the ginger cat was orange, grey, yellow)', () => {
    const scenes = [
      'A fluffy ginger cat sitting on a sunny windowsill',
      'A happy cat curled up in a soft blanket',
      'A cat resting quietly, eyes half closed',
      'A cat being gently petted',
    ];
    // The character's description decides it: ginger is the first cat palette.
    const look = 'Ginger Cat: A soft, fluffy ginger cat with watercolour textures.';
    expect(scenes.map((p) => subjectLayout(p, 540, 960, 123, look)?.palette)).toEqual([0, 0, 0, 0]);
    // Without one, the project's seed decides, the same for every scene.
    const bySeed = new Set(scenes.slice(1).map((p) => subjectLayout(p, 540, 960, 77)?.palette));
    expect(bySeed.size).toBe(1);
    // A colour named in the scene itself still wins.
    expect(subjectLayout('A grey cat on a wall', 540, 960, 123, look)?.palette).toBe(1);
  });

  it('keeps the subject clear of the title card and the captions, in portrait and landscape', () => {
    for (const [w, h] of [
      [540, 960],
      [960, 540],
      [720, 720],
    ] as const) {
      for (const p of ['A cat playing', 'A puppy running', 'A parrot in the canopy']) {
        for (const seed of [1, 2, 3, 4, 5]) {
          const l = subjectLayout(p, w, h, seed);
          expect(l).not.toBeNull();
          // Below the scene's on-screen text, above the centred title (50 %) and the captions.
          expect(l!.top).toBeGreaterThanOrEqual(SUBJECT_BAND.top - 0.001);
          expect(l!.bottom).toBeLessThanOrEqual(0.46);
          expect(l!.bottom).toBeLessThan(1 - SAFE_AREA.captionBottom - 0.15);
        }
      }
    }
    expect(subjectLayout('Calm sunset over hills', 540, 960, 1)).toBeNull();
  });

  it('never fetches anything', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await new IllustrationImageAdapter().generate({
      prompt: 'desert camel',
      width: 64,
      height: 64,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('createMediaAdapters', () => {
  it('uses paid keys first, free providers in production, mocks in development', () => {
    const paid = createMediaAdapters({
      NODE_ENV: 'production',
      ELEVENLABS_API_KEY: 'k',
      IMAGE_PROVIDER_API_KEY: 'k',
    });
    expect([paid.voice.provider, paid.image.provider]).toEqual(['elevenlabs', 'openai']);
    const free = createMediaAdapters({ NODE_ENV: 'production' });
    expect([free.voice.provider, free.image.provider]).toEqual(['espeak', 'illustration']);
    const dev = createMediaAdapters({ NODE_ENV: 'development' });
    expect([dev.voice.provider, dev.image.provider]).toEqual(['mock', 'mock']);
    const chosen = createMediaAdapters({
      VOICE_PROVIDER: 'espeak',
      // The old stock photo setting now means the in-house illustrations.
      STOCK_IMAGE_PROVIDER: 'openverse',
    });
    expect([chosen.voice.provider, chosen.image.provider]).toEqual(['espeak', 'illustration']);
  });
});
