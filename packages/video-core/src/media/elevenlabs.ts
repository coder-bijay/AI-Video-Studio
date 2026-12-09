import type { SynthesisInput, Voice, VoiceAdapter } from './types.js';
import { MediaProviderError } from './types.js';

type FetchFn = typeof fetch;

export interface ElevenLabsOptions {
  apiKey: string;
  model?: string | undefined;
  baseUrl?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
}

interface TimestampResponse {
  audio_base64: string;
  alignment?: {
    characters: string[];
    character_start_times_seconds: number[];
    character_end_times_seconds: number[];
  } | null;
}

/**
 * ElevenLabs text-to-speech with character timestamps (P08-BE-02). The key stays server-side;
 * errors are reduced to safe messages so provider bodies never reach users or logs.
 */
export class ElevenLabsVoiceAdapter implements VoiceAdapter {
  readonly provider = 'elevenlabs';
  readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;

  constructor(private readonly opts: ElevenLabsOptions) {
    this.model = opts.model || 'eleven_multilingual_v2';
    this.baseUrl = opts.baseUrl ?? 'https://api.elevenlabs.io';
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  private async call(path: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 60_000);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        headers: { 'xi-api-key': this.opts.apiKey, 'content-type': 'application/json' },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new MediaProviderError('The voice provider could not be reached', true);
    }
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      throw new MediaProviderError(
        res.status === 401 || res.status === 403
          ? 'The voice provider rejected the API key'
          : `The voice provider returned an error (${String(res.status)})`,
        retryable,
      );
    }
    return res;
  }

  async listVoices(signal?: AbortSignal): Promise<Voice[]> {
    const res = await this.call('/v1/voices', { method: 'GET' }, signal);
    const body = (await res.json()) as {
      voices?: {
        voice_id: string;
        name: string;
        labels?: Record<string, string>;
        description?: string;
      }[];
    };
    return (body.voices ?? []).map((v) => ({
      id: v.voice_id,
      name: v.name,
      // Multilingual models speak every supported language with any voice.
      languages: ['en', 'ne'],
      description: v.description ?? Object.values(v.labels ?? {}).join(', '),
    }));
  }

  async synthesize(input: SynthesisInput, signal?: AbortSignal) {
    if (!/^[A-Za-z0-9]{8,64}$/.test(input.voiceId))
      throw new MediaProviderError('Choose a valid voice', false);
    const res = await this.call(
      `/v1/text-to-speech/${input.voiceId}/with-timestamps?output_format=mp3_44100_128`,
      {
        method: 'POST',
        body: JSON.stringify({
          text: input.text,
          model_id: this.model,
          language_code: input.language,
          voice_settings: { speed: input.speed, stability: 0.5, similarity_boost: 0.75 },
        }),
      },
      signal,
    );
    const body = (await res.json()) as TimestampResponse;
    if (!body.audio_base64)
      throw new MediaProviderError('The voice provider returned no audio', true);
    const a = body.alignment;
    const durationSec = a?.character_end_times_seconds.at(-1) ?? 0;
    return {
      audio: new Uint8Array(Buffer.from(body.audio_base64, 'base64')),
      mimeType: 'audio/mpeg',
      extension: 'mp3',
      durationSec: durationSec || Math.max(1, input.text.split(/\s+/).length / 2.6),
      alignment: a
        ? {
            characters: a.characters,
            starts: a.character_start_times_seconds,
            ends: a.character_end_times_seconds,
          }
        : null,
    };
  }
}
