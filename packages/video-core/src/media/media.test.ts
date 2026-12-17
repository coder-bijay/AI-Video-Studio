import { describe, expect, it, vi } from 'vitest';
import {
  applyPronunciations,
  buildCues,
  chunkText,
  createMediaAdapters,
  ElevenLabsVoiceAdapter,
  encodePng,
  generationKey,
  MediaProviderError,
  MockImageAdapter,
  MockVoiceAdapter,
  OpenAiImageAdapter,
  pngSize,
  sniffMime,
  synthWav,
  toSrt,
  toVtt,
  vttToSrt,
  wavDuration,
  wrapCue,
} from './index.js';

describe('wav and png', () => {
  it('writes a WAV whose header reports its duration', () => {
    expect(wavDuration(synthWav(2.5))).toBeCloseTo(2.5, 2);
    expect(sniffMime(synthWav(0.2))).toBe('audio/wav');
  });
  it('encodes a valid PNG', () => {
    const png = encodePng(4, 3, () => [10, 20, 30]);
    expect(sniffMime(png)).toBe('image/png');
    expect(pngSize(png)).toEqual({ width: 4, height: 3 });
  });
});

describe('sniffMime', () => {
  const bytes = (...v: (number | string)[]) =>
    new Uint8Array(
      v.flatMap((x) => (typeof x === 'string' ? Array.from(x, (c) => c.charCodeAt(0)) : [x])),
    );
  it('recognises allowed types by signature', () => {
    expect(sniffMime(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffMime(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('image/webp');
    expect(sniffMime(bytes('ID3', 4, 0))).toBe('audio/mpeg');
    expect(sniffMime(bytes(0, 0, 0, 0x20, 'ftypisom'))).toBe('video/mp4');
  });
  it('rejects anything else, whatever its name', () => {
    expect(sniffMime(bytes('<svg xmlns='))).toBeNull();
    expect(sniffMime(bytes('MZ', 0x90, 0))).toBeNull();
    expect(sniffMime(bytes('%PDF-1.7'))).toBeNull();
  });
});

describe('subtitles', () => {
  it('chunks at sentences and wraps to two lines of at most 42 characters', () => {
    const chunks = chunkText(
      'Cats purr when they are content. They also purr when they are hurt or frightened, which surprises many owners who assume it is always happiness.',
    );
    expect(chunks[0]).toBe('Cats purr when they are content.');
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(84);
      for (const line of wrapCue(c).split('\n')) expect(line.length).toBeLessThanOrEqual(42);
    }
  });
  it('times cues inside each segment without overlaps', () => {
    const cues = buildCues([
      { start: 0, duration: 4, text: 'First scene says this. And then this.' },
      { start: 4, duration: 3, text: 'Second scene.' },
    ]);
    expect(cues.map((c) => c.text)).toEqual([
      'First scene says this.',
      'And then this.',
      'Second scene.',
    ]);
    expect(cues[0]?.start).toBe(0);
    expect(cues[2]?.start).toBe(4);
    for (let i = 1; i < cues.length; i++)
      expect(cues[i]?.start).toBeGreaterThanOrEqual(cues[i - 1]?.end ?? 0);
    expect(cues.at(-1)?.end).toBeLessThanOrEqual(7.001);
  });
  it('uses provider character timings when given', async () => {
    const tts = await new MockVoiceAdapter().synthesize({
      text: 'One two. Three four.',
      voiceId: 'v',
      language: 'en',
      speed: 1,
    });
    const cues = buildCues([
      {
        start: 10,
        duration: tts.durationSec,
        text: 'One two. Three four.',
        alignment: tts.alignment,
      },
    ]);
    expect(cues).toHaveLength(2);
    expect(cues[1]?.start).toBeGreaterThan(10);
    expect(cues[1]?.start).toBeCloseTo(10 + (tts.alignment.starts[9] ?? 0), 2);
  });
  it('formats VTT and SRT', () => {
    const cues = [{ index: 1, start: 61.5, end: 63.25, text: 'Hello' }];
    expect(toVtt(cues)).toBe('WEBVTT\n\n1\n00:01:01.500 --> 00:01:03.250\nHello\n');
    expect(toSrt(cues)).toBe('1\n00:01:01,500 --> 00:01:03,250\nHello\n');
    // Our own VTT round-trips to the same SRT, and stray blocks or cue settings are dropped.
    expect(vttToSrt(toVtt(cues))).toBe(toSrt(cues));
    expect(
      vttToSrt(
        'WEBVTT\r\n\r\nNOTE hi\r\n\r\n00:00:01.000 --> 00:00:02.000 align:start\r\nA\nB\r\n\r\n9\n00:00:03.000 --> 00:00:04.000\n   \n',
      ),
    ).toBe('1\n00:00:01,000 --> 00:00:02,000\nA\nB\n');
  });
});

describe('pronunciation and keys', () => {
  it('replaces whole words only, longest first, any case', () => {
    expect(
      applyPronunciations('NASA and nasal. Kathmandu Valley!', [
        { term: 'NASA', say: 'nassa' },
        { term: 'Kathmandu', say: 'Kaath-man-du' },
        { term: 'Kathmandu Valley', say: 'the valley' },
      ]),
    ).toBe('nassa and nasal. the valley!');
    expect(applyPronunciations('नेपाल राम्रो', [{ term: 'नेपाल', say: 'ने-पाल' }])).toBe('ने-पाल राम्रो');
  });
  it('generation keys ignore property order', () => {
    expect(generationKey({ a: 1, b: { c: 2, d: 3 } })).toBe(
      generationKey({ b: { d: 3, c: 2 }, a: 1 }),
    );
    expect(generationKey({ a: 1 })).not.toBe(generationKey({ a: 2 }));
  });
});

describe('adapters', () => {
  it('uses mocks without keys', () => {
    const a = createMediaAdapters({});
    expect([a.voice.provider, a.image.provider, a.motion]).toEqual(['mock', 'mock', null]);
    const real = createMediaAdapters({ ELEVENLABS_API_KEY: 'k', IMAGE_PROVIDER_API_KEY: 'k' });
    expect([real.voice.provider, real.image.provider]).toEqual(['elevenlabs', 'openai']);
  });
  it('mock image is deterministic and portrait', async () => {
    const img = new MockImageAdapter();
    const a = await img.generate({ prompt: 'cat', width: 1080, height: 1920 });
    const b = await img.generate({ prompt: 'cat', width: 1080, height: 1920 });
    expect(Buffer.from(a.image).equals(Buffer.from(b.image))).toBe(true);
    expect(a.height).toBeGreaterThan(a.width);
  });
  it('ElevenLabs sends the key in a header and decodes audio with timings', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          audio_base64: Buffer.from('ID3abc').toString('base64'),
          alignment: {
            characters: ['H', 'i'],
            character_start_times_seconds: [0, 0.2],
            character_end_times_seconds: [0.2, 0.5],
          },
        }),
      ),
    );
    const tts = new ElevenLabsVoiceAdapter({ apiKey: 'secret-key', fetchFn });
    const r = await tts.synthesize({
      text: 'Hi',
      voiceId: 'Abcdefgh1234',
      language: 'en',
      speed: 1,
    });
    expect(r.durationSec).toBe(0.5);
    expect(sniffMime(r.audio)).toBe('audio/mpeg');
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    const body = typeof init?.body === 'string' ? init.body : '';
    expect(url as string).toContain('/v1/text-to-speech/Abcdefgh1234/with-timestamps');
    expect((init?.headers as Record<string, string>)['xi-api-key']).toBe('secret-key');
    expect(body).not.toContain('secret-key');
  });
  it('ElevenLabs finds free kids voices in the library and marks kids voices in the account', async () => {
    const shared = (voices: unknown[]) => new Response(JSON.stringify({ voices }));
    const lib = (id: string, name: string, extra: object = {}) => ({
      voice_id: id,
      public_owner_id: `pub${id}`,
      name,
      description: 'Warm narrator',
      language: 'en',
      preview_url: 'https://cdn.example.com/a.mp3',
      ...extra,
    });
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockImplementation((url) =>
        Promise.resolve(
          (url as string).includes('search=kid')
            ? shared([
                lib('kidvoice001', 'Kids Storyteller Mia', { age: 'young', gender: 'female' }),
                lib('paidvoice01', 'Kid Paid', { free_users_allowed: false }),
                lib('frenchkid01', 'Kid French', { language: 'fr' }),
                lib('adultvoice1', 'Deep Movie Trailer'),
              ])
            : shared([lib('kidvoice001', 'Kids Storyteller Mia')]),
        ),
      );
    const tts = new ElevenLabsVoiceAdapter({ apiKey: 'k', fetchFn });
    const kids = await tts.findKidsVoices('en');
    expect(kids).toEqual([
      {
        id: 'kidvoice001',
        name: 'Kids Storyteller Mia',
        description: 'Warm narrator · female · young',
        previewUrl: 'https://cdn.example.com/a.mp3',
        ownerPublicId: 'pubkidvoice001',
        language: 'en',
      },
    ]);
    expect(fetchFn.mock.calls[0]?.[0] as string).toContain('/v1/shared-voices?');

    const account = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          voices: [
            { voice_id: 'a1', name: 'Adam', labels: { age: 'middle aged' } },
            {
              voice_id: 'b2',
              name: 'Lily',
              labels: { use_case: "children's stories" },
              preview_url: 'javascript:alert(1)',
            },
          ],
        }),
      ),
    );
    const listed = await new ElevenLabsVoiceAdapter({ apiKey: 'k', fetchFn: account }).listVoices();
    expect(listed.map((v) => [v.id, v.kids, v.previewUrl])).toEqual([
      ['a1', false, null],
      ['b2', true, null],
    ]);
  });
  it('ElevenLabs tells an account out of credits apart from a bad key (QA: "rejected the API key")', async () => {
    const say = async (status: number, detail: unknown) => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(JSON.stringify({ detail }), { status }));
      return new ElevenLabsVoiceAdapter({ apiKey: 'secret-key', fetchFn })
        .synthesize({ text: 'Hi', voiceId: 'Abcdefgh1234', language: 'en', speed: 1 })
        .then(
          () => null,
          (e: unknown) => e as MediaProviderError,
        );
    };
    const out = await say(401, {
      status: 'quota_exceeded',
      message: 'This request exceeds your quota of 10000 (secret-key)',
    });
    expect(out?.message).toMatch(/no credits left/);
    expect(out?.message).not.toContain('secret-key');
    expect(out?.retryable).toBe(false);
    expect(
      (await say(401, { status: 'missing_permissions', code: 'unauthorized' }))?.message,
    ).toMatch(/missing a permission/);
    expect((await say(401, { status: 'invalid_api_key' }))?.message).toBe(
      'The voice provider rejected the API key',
    );
    expect((await say(401, 'nope'))?.message).toBe('The voice provider rejected the API key');
  });

  it('ElevenLabs explains a full voice library when adding a voice', async () => {
    const full = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 400 }));
    const err = await new ElevenLabsVoiceAdapter({ apiKey: 'k', fetchFn: full })
      .addLibraryVoice({
        id: 'kidvoice001',
        name: 'Mia',
        description: '',
        previewUrl: null,
        ownerPublicId: 'pubkidvoice001',
        language: 'en',
      })
      .then(
        () => new Error('expected a failure'),
        (e: unknown) => e as Error,
      );
    expect(err.message).toMatch(/no free voice slots/);
    const ok = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ voice_id: 'newid12345' })));
    const id = await new ElevenLabsVoiceAdapter({ apiKey: 'k', fetchFn: ok }).addLibraryVoice({
      id: 'kidvoice001',
      name: 'Mia',
      description: '',
      previewUrl: null,
      ownerPublicId: 'pubkidvoice001',
      language: 'en',
    });
    expect(id).toBe('newid12345');
    expect(ok.mock.calls[0]?.[0] as string).toContain('/v1/voices/add/pubkidvoice001/kidvoice001');
  });
  it('provider errors are safe and classified', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{"detail":"bad key sk-123"}', { status: 401 }));
    const err = await new ElevenLabsVoiceAdapter({ apiKey: 'k', fetchFn })
      .synthesize({ text: 'x', voiceId: 'Abcdefgh1234', language: 'en', speed: 1 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MediaProviderError);
    expect((err as MediaProviderError).message).not.toContain('sk-123');
    expect((err as MediaProviderError).retryable).toBe(false);
    const busy = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 }));
    const e2 = await new OpenAiImageAdapter({ apiKey: 'k', fetchFn: busy })
      .generate({ prompt: 'p', width: 1080, height: 1920 })
      .catch((e: unknown) => e);
    expect((e2 as MediaProviderError).retryable).toBe(true);
  });
  it('rejects voice ids that could alter the request path', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    await expect(
      new ElevenLabsVoiceAdapter({ apiKey: 'k', fetchFn }).synthesize({
        text: 'x',
        voiceId: '../v1/user',
        language: 'en',
        speed: 1,
      }),
    ).rejects.toThrow('valid voice');
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
