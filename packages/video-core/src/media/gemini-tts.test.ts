import { describe, expect, it, vi } from 'vitest';
import { createMediaAdapters } from './factory.js';
import { GeminiVoiceAdapter, geminiSpeechStyle, GEMINI_VOICES, pcmToWav } from './gemini-tts.js';
import { synthWav, wavDuration } from './wav.js';

const urlOf = (u: unknown) => (typeof u === 'string' ? u : u instanceof URL ? u.href : '');

const audioBody = (data: Uint8Array, mimeType = 'audio/wav') =>
  new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ inlineData: { mimeType, data: Buffer.from(data).toString('base64') } }],
          },
        },
      ],
    }),
    { status: 200 },
  );
const quotaBody = () =>
  new Response(
    JSON.stringify({
      error: {
        code: 429,
        details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '120s' }],
      },
    }),
    { status: 429 },
  );

describe('GeminiVoiceAdapter', () => {
  it('sends the words alone, with the reading style as speech metadata (Interactions API)', async () => {
    const fetchFn = vi.fn(
      async (_u: string | URL | Request, _i?: RequestInit) =>
        new Response(
          JSON.stringify({
            steps: [
              { content: [{ type: 'audio', data: Buffer.from(synthWav(2)).toString('base64') }] },
            ],
          }),
        ),
    );
    const a = new GeminiVoiceAdapter({ apiKey: 'k', fetchFn });
    const r = await a.synthesize({
      text: 'नमस्ते साथी',
      voiceId: 'gemini-kids-puck',
      language: 'ne',
      speed: 1,
    });
    expect(r.mimeType).toBe('audio/wav');
    expect(r.durationSec).toBeCloseTo(2, 1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(urlOf(url)).toMatch(/\/v1beta\/interactions$/);
    const body = JSON.parse(init?.body as string);
    expect(body.model).toBe('gemini-3.8-flash-tts');
    expect(body.generation_config.speech_config[0].voice).toBe('Puck');
    const item = body.input[0].content[0];
    expect(item.text).toBe('नमस्ते साथी');
    expect(item.annotations[0]).toMatchObject({ type: 'speech_metadata' });
    expect(item.annotations[0].style).toContain('native Nepali speaker');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('k');
  });

  it('sends only the words to models without speech metadata', async () => {
    const fetchFn = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) =>
      audioBody(synthWav(1)),
    );
    await new GeminiVoiceAdapter({
      apiKey: 'k',
      models: 'gemini-2.5-flash-preview-tts',
      fetchFn,
    }).synthesize({
      text: 'Sweet dreams.',
      voiceId: 'gemini-kids-leda',
      language: 'en',
      speed: 1,
    });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(urlOf(url)).toContain('/models/gemini-2.5-flash-preview-tts:generateContent');
    const body = JSON.parse(init?.body as string);
    expect(body.contents[0].parts).toEqual([{ text: 'Sweet dreams.' }]);
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe(
      'Leda',
    );
  });

  it('wraps bare L16 PCM in a WAV header', async () => {
    const pcm = new Uint8Array(24000 * 2); // one second at 24 kHz
    const fetchFn = vi.fn(async () => audioBody(pcm, 'audio/L16;codec=pcm;rate=24000'));
    const r = await new GeminiVoiceAdapter({ apiKey: 'k', fetchFn }).synthesize({
      text: 'Hi',
      voiceId: 'x',
      language: 'en',
      speed: 1,
    });
    expect(r.durationSec).toBeCloseTo(1, 2);
    expect(wavDuration(pcmToWav(pcm, 24000))).toBeCloseTo(1, 2);
  });

  it('moves to the next model when one is out of quota, and rests it until it comes back', async () => {
    let now = 0;
    const fetchFn = vi.fn(async (u: string | URL | Request) =>
      urlOf(u).includes('model-a') ? quotaBody() : audioBody(synthWav(1)),
    );
    const a = new GeminiVoiceAdapter({
      apiKey: 'k',
      models: 'model-a, model-b',
      fetchFn,
      now: () => now,
    });
    const input = { text: 'Hi', voiceId: 'gemini-sulafat', language: 'en', speed: 1 };
    await a.synthesize(input);
    await a.synthesize(input);
    expect(fetchFn.mock.calls.map(([u]) => urlOf(u).includes('model-a'))).toEqual([
      true,
      false,
      false,
    ]);
    now = 121_000;
    await a.synthesize(input);
    expect(urlOf(fetchFn.mock.calls[3]?.[0])).toContain('model-a');
  });

  it('says the allowance is used up when every model is', async () => {
    const a = new GeminiVoiceAdapter({
      apiKey: 'k',
      models: 'm1,m2',
      fetchFn: vi.fn(async () => quotaBody()),
    });
    await expect(
      a.synthesize({ text: 'Hi', voiceId: 'x', language: 'en', speed: 1 }),
    ).rejects.toMatchObject({
      retryable: true,
      message: expect.stringMatching(/allowance/),
    });
  });

  it('never retries a rejected key', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 403 }));
    await expect(
      new GeminiVoiceAdapter({ apiKey: 'k', fetchFn }).synthesize({
        text: 'Hi',
        voiceId: 'x',
        language: 'en',
        speed: 1,
      }),
    ).rejects.toMatchObject({ retryable: false });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('describes the pace and leaves the accent out of English', () => {
    const v = GEMINI_VOICES[0]!;
    expect(geminiSpeechStyle(v, 'en', 0.8)).toContain('a little slowly');
    expect(geminiSpeechStyle(v, 'en', 1)).not.toContain('Nepali');
  });
});

describe('voice provider selection', () => {
  it('uses Gemini voices when only the Gemini key is set, and Azure first with Gemini as backup when both are', () => {
    const both = { GEMINI_API_KEY: 'g', AZURE_SPEECH_KEY: 'a', AZURE_SPEECH_REGION: 'eastus' };
    expect(createMediaAdapters({ GEMINI_API_KEY: 'g' }).voice.provider).toBe('gemini');
    expect(createMediaAdapters(both).voice.provider).toBe('azure+gemini');
    expect(createMediaAdapters({ ...both, VOICE_PROVIDER: 'azure' }).voice.provider).toBe(
      'azure+gemini',
    );
    expect(createMediaAdapters({ ...both, VOICE_PROVIDER: 'gemini' }).voice.provider).toBe(
      'gemini',
    );
    expect(
      createMediaAdapters({ AZURE_SPEECH_KEY: 'a', AZURE_SPEECH_REGION: 'eastus' }).voice.provider,
    ).toBe('azure');
    expect(createMediaAdapters({ ...both, ELEVENLABS_API_KEY: 'e' }).voice.provider).toBe(
      'elevenlabs',
    );
    expect(
      createMediaAdapters({ GEMINI_API_KEY: 'g', VOICE_PROVIDER: 'espeak' }).voice.provider,
    ).toBe('espeak');
  });
});
