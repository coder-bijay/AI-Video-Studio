import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { ESPEAK_VOICES, EspeakVoiceAdapter } from './espeak.js';
import { createMediaAdapters } from './factory.js';
import { encodePng } from './png.js';
import { keywordsOf, OpenverseImageAdapter } from './openverse.js';
import { synthWav, wavDuration } from './wav.js';

const urlOf = (i: unknown) => (i instanceof URL ? i.href : (i as string));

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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const png = encodePng(4, 4, () => [10, 20, 30]);

describe('OpenverseImageAdapter', () => {
  it('builds a keyword search from a descriptive prompt', () => {
    expect(keywordsOf('A cinematic close-up photo of a red fox in deep snow, soft light')).toEqual([
      'red',
      'fox',
      'deep',
      'snow',
    ]);
  });

  it('searches public domain photos only, downloads through the Openverse proxy and keeps the credit', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(urlOf(input));
      if (url.pathname === '/v1/images/')
        return json({
          results: [
            // A claimable license slipping through the filter is skipped.
            { id: 'byfox', attribution: '"Fox" by Ann, CC BY 2.0', license: 'by' },
            {
              id: 'abc',
              width: 800,
              height: 1200,
              attribution: '"Fox" by Jane, marked with CC0 1.0',
              license: 'cc0',
              foreign_landing_url: 'https://commons.wikimedia.org/wiki/File:Fox.jpg',
            },
          ],
        });
      return new Response(png, { status: 200 });
    });
    const r = await new OpenverseImageAdapter({ fetchFn }).generate({
      prompt: 'A red fox in snow',
      width: 1080,
      height: 1920,
    });
    expect(r).toMatchObject({
      mimeType: 'image/png',
      width: 800,
      attribution: '"Fox" by Jane, marked with CC0 1.0',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Fox.jpg',
    });
    const search = new URL(urlOf(fetchFn.mock.calls[0]?.[0]));
    expect(search.host).toBe('api.openverse.org');
    expect(search.searchParams.get('q')).toBe('red fox snow');
    expect(search.searchParams.get('aspect_ratio')).toBe('tall');
    expect(search.searchParams.get('license')).toBe('cc0,pdm');
    expect(search.searchParams.get('excluded_source')).toBe('flickr');
    expect(search.searchParams.has('license_type')).toBe(false);
    // The image comes from Openverse's own proxy, never from the original host.
    expect(urlOf(fetchFn.mock.calls[1]?.[0])).toBe(
      'https://api.openverse.org/v1/images/abc/thumb/?full_size=true',
    );
  });

  it('tries shorter searches, then uses a plain background', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => json({ results: [] }));
    const r = await new OpenverseImageAdapter({ fetchFn }).generate({
      prompt: 'quantum zebra marmalade orchestra',
      width: 1080,
      height: 1920,
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(r.attribution).toMatch(/Plain background/);
  });

  it('refuses a download that is not an image', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (input) =>
      new URL(urlOf(input)).pathname === '/v1/images/'
        ? json({ results: [{ id: 'x', attribution: 'a', license: 'pdm' }] })
        : new Response('<html>', { status: 200 }),
    );
    const r = await new OpenverseImageAdapter({ fetchFn }).generate({
      prompt: 'lighthouse',
      width: 100,
      height: 100,
    });
    expect(r.attribution).toMatch(/Plain background/);
  });

  it('reports rate limits as retryable', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => json({}, 429));
    await expect(
      new OpenverseImageAdapter({ fetchFn }).generate({ prompt: 'cat', width: 1, height: 1 }),
    ).rejects.toMatchObject({ retryable: true });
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
    expect([free.voice.provider, free.image.provider]).toEqual(['espeak', 'openverse']);
    const dev = createMediaAdapters({ NODE_ENV: 'development' });
    expect([dev.voice.provider, dev.image.provider]).toEqual(['mock', 'mock']);
    const chosen = createMediaAdapters({
      VOICE_PROVIDER: 'espeak',
      STOCK_IMAGE_PROVIDER: 'openverse',
    });
    expect([chosen.voice.provider, chosen.image.provider]).toEqual(['espeak', 'openverse']);
  });
});
