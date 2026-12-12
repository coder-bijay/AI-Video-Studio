import { describe, expect, it, vi } from 'vitest';
import { FallbackVoiceAdapter } from './fallback.js';
import type { SynthesisInput, Voice, VoiceAdapter } from './types.js';
import { MediaProviderError } from './types.js';
import { synthWav } from './wav.js';

const fake = (provider: string, ids: string[], fail?: MediaProviderError) => {
  const calls: SynthesisInput[] = [];
  const adapter: VoiceAdapter = {
    provider,
    model: `${provider}-model`,
    listVoices: () =>
      Promise.resolve(
        ids.map((id): Voice => ({ id, name: id, languages: ['en', 'ne'], description: '' })),
      ),
    synthesize: (input) => {
      calls.push(input);
      if (fail) return Promise.reject(fail);
      return Promise.resolve({
        audio: synthWav(1),
        mimeType: 'audio/wav',
        extension: 'wav',
        durationSec: 1,
        alignment: null,
      });
    },
  };
  return { adapter, calls };
};

const input = (voiceId: string, language = 'ne'): SynthesisInput => ({
  text: 'नमस्ते',
  voiceId,
  language,
  speed: 1,
});

describe('FallbackVoiceAdapter', () => {
  it('speaks with the first provider when it works, and lists every voice once, first provider first', async () => {
    const azure = fake('azure', ['azure-ne-kid-girl', 'azure-ne-female']);
    const gemini = fake('gemini', ['gemini-kids-leda', 'gemini-sulafat']);
    const voice = new FallbackVoiceAdapter([azure.adapter, gemini.adapter]);
    expect(voice.provider).toBe('azure+gemini');
    expect((await voice.listVoices()).map((v) => v.id)).toEqual([
      'azure-ne-kid-girl',
      'azure-ne-female',
      'gemini-kids-leda',
      'gemini-sulafat',
    ]);
    const r = await voice.synthesize(input('azure-ne-female'));
    expect(r).toMatchObject({
      provider: 'azure',
      model: 'azure-model',
      voiceId: 'azure-ne-female',
    });
    expect(gemini.calls).toHaveLength(0);
  });

  it('hands the narration to the backup, in the twin voice, when the first provider runs out', async () => {
    const onFallback = vi.fn();
    const azure = fake(
      'azure',
      ['azure-ne-kid-girl', 'azure-en-kid-girl', 'azure-ne-female'],
      new MediaProviderError('The free voice allowance is used up for now; try again later', true),
    );
    const gemini = fake('gemini', ['gemini-kids-leda', 'gemini-sulafat']);
    const voice = new FallbackVoiceAdapter([azure.adapter, gemini.adapter], { onFallback });
    const r = await voice.synthesize(input('azure-ne-female'));
    expect(r).toMatchObject({ provider: 'gemini', voiceId: 'gemini-sulafat' });
    expect(gemini.calls[0]?.voiceId).toBe('gemini-sulafat');
    expect(onFallback).toHaveBeenCalledWith(
      'azure',
      'gemini',
      'The free voice allowance is used up for now; try again later',
    );
  });

  it("tries a chosen voice's own provider first, and maps English kids to Azure's English child", async () => {
    const azure = fake('azure', ['azure-ne-kid-girl', 'azure-en-kid-girl']);
    const gemini = fake('gemini', ['gemini-kids-leda'], new MediaProviderError('down', true));
    const voice = new FallbackVoiceAdapter([azure.adapter, gemini.adapter]);
    const r = await voice.synthesize(input('gemini-kids-leda', 'en'));
    expect(gemini.calls[0]?.voiceId).toBe('gemini-kids-leda');
    expect(r).toMatchObject({ provider: 'azure', voiceId: 'azure-en-kid-girl' });
    await voice.synthesize(input('gemini-kids-leda', 'ne'));
    expect(azure.calls[1]?.voiceId).toBe('azure-ne-kid-girl');
  });

  it("throws the last provider's error when every provider fails", async () => {
    const azure = fake('azure', ['azure-ne-female'], new MediaProviderError('a down', true));
    const gemini = fake('gemini', ['gemini-sulafat'], new MediaProviderError('g used up', true));
    const voice = new FallbackVoiceAdapter([azure.adapter, gemini.adapter]);
    await expect(voice.synthesize(input('azure-ne-female'))).rejects.toThrow('g used up');
  });

  it('stops at once when the job is cancelled', async () => {
    const azure = fake('azure', ['azure-ne-female'], new MediaProviderError('a down', true));
    const gemini = fake('gemini', ['gemini-sulafat']);
    const voice = new FallbackVoiceAdapter([azure.adapter, gemini.adapter]);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(voice.synthesize(input('azure-ne-female'), ctrl.signal)).rejects.toThrow(
      'cancelled',
    );
    expect(gemini.calls).toHaveLength(0);
  });
});
