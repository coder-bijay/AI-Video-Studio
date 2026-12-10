import { describe, expect, it, vi } from 'vitest';
import { AZURE_VOICES, AzureVoiceAdapter, azureSsml } from './azure.js';
import { createMediaAdapters } from './factory.js';
import { synthWav } from './wav.js';

const ok = () =>
  vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(synthWav(2)));

describe('AzureVoiceAdapter', () => {
  it('sends escaped SSML with the voice, pitch and pace, and returns WAV audio', async () => {
    const fetchFn = ok();
    const a = new AzureVoiceAdapter({ apiKey: 'k', region: 'centralindia', fetchFn });
    const r = await a.synthesize({
      text: 'नमस्ते <b>&',
      voiceId: 'azure-ne-kid-boy',
      language: 'ne',
      speed: 1,
    });
    expect(r.mimeType).toBe('audio/wav');
    expect(r.durationSec).toBeCloseTo(2, 1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('https://centralindia.tts.speech.microsoft.com/cognitiveservices/v1');
    const body = init?.body as string;
    expect(body).toContain('name="ne-NP-SagarNeural"');
    expect(body).toContain('pitch="+40%"');
    expect(body).toContain('rate="+8%"');
    expect(body).toContain('नमस्ते &lt;b&gt;&amp;');
    expect((init?.headers as Record<string, string>)['Ocp-Apim-Subscription-Key']).toBe('k');
  });

  it('falls back to a voice for the language when the voice is from another provider', () => {
    expect(AzureVoiceAdapter.voiceFor('espeak-f', 'ne').locale).toBe('ne-NP');
    expect(AzureVoiceAdapter.voiceFor('nope', 'en').languages).toContain('en');
  });

  it('clamps the pace', () => {
    const plain = AZURE_VOICES.find((v) => v.id === 'azure-ne-female');
    if (!plain) throw new Error('missing voice');
    expect(azureSsml(plain, 'x', 3)).toContain('rate="+20%"');
    expect(azureSsml(plain, 'x', 0.1)).toContain('rate="-30%"');
  });

  it('lists kids voices, including Nepali ones', async () => {
    const voices = await new AzureVoiceAdapter({ apiKey: 'k', region: 'eastus' }).listVoices();
    expect(voices.filter((v) => v.kids && v.languages.includes('ne')).length).toBe(2);
  });

  it('reports a rejected key and a used-up allowance safely', async () => {
    const fail = (status: number) =>
      new AzureVoiceAdapter({
        apiKey: 'secret',
        region: 'eastus',
        fetchFn: vi.fn(async () => new Response('provider body', { status })),
      }).synthesize({ text: 'hi', voiceId: 'azure-ne-male', language: 'ne', speed: 1 });
    await expect(fail(401)).rejects.toMatchObject({ retryable: false, message: /rejected/ });
    await expect(fail(429)).rejects.toMatchObject({ retryable: true, message: /allowance/ });
  });
});

describe('createMediaAdapters voice choice', () => {
  const azure = { AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'eastus' };
  it('uses Azure when its key is set and no ElevenLabs key', () => {
    expect(createMediaAdapters({ NODE_ENV: 'production', ...azure }).voice.provider).toBe('azure');
  });
  it('prefers ElevenLabs unless VOICE_PROVIDER=azure', () => {
    const both = { NODE_ENV: 'production', ELEVENLABS_API_KEY: 'e', ...azure };
    expect(createMediaAdapters(both).voice.provider).toBe('elevenlabs');
    expect(createMediaAdapters({ ...both, VOICE_PROVIDER: 'azure' }).voice.provider).toBe('azure');
  });
  it('needs the region too', () => {
    expect(
      createMediaAdapters({ NODE_ENV: 'production', AZURE_SPEECH_KEY: 'k' }).voice.provider,
    ).toBe('espeak');
  });
});
