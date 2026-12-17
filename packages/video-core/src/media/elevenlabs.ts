import type { LibraryVoice, SynthesisInput, Voice, VoiceAdapter } from './types.js';
import { isKidsVoice, MediaProviderError } from './types.js';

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
      // ElevenLabs answers 401 both for a bad key and for an account out of credits; only its
      // error code is read (never the body text, which can echo the request).
      const code = res.status === 401 || res.status === 429 ? await errorCode(res) : null;
      if (code === 'quota_exceeded')
        throw new MediaProviderError(
          'The voice provider account has no credits left; add credits or pick another voice provider',
          false,
        );
      if (code === 'missing_permissions')
        throw new MediaProviderError(
          'The voice provider API key is missing a permission this needs (text to speech)',
          false,
        );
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
        preview_url?: string | null;
      }[];
    };
    return (body.voices ?? []).map((v) => {
      const description = v.description ?? Object.values(v.labels ?? {}).join(', ');
      return {
        id: v.voice_id,
        name: v.name,
        // Multilingual models speak every supported language with any voice.
        languages: ['en', 'ne'],
        description,
        kids: isKidsVoice({
          name: v.name,
          description: `${description} ${Object.values(v.labels ?? {}).join(' ')}`,
        }),
        previewUrl: httpsUrl(v.preview_url),
      };
    });
  }

  /**
   * Kids' voices from the ElevenLabs voice library: free-to-use ones in the language, recognised
   * from their name and description (kid characters, kids' storytellers, bedtime stories).
   */
  async findKidsVoices(language: string, signal?: AbortSignal): Promise<LibraryVoice[]> {
    const found = new Map<string, LibraryVoice>();
    for (const search of ['kid', 'children', 'bedtime story', 'cartoon']) {
      const q = new URLSearchParams({ page_size: '30', search, language });
      const res = await this.call(`/v1/shared-voices?${q.toString()}`, { method: 'GET' }, signal);
      const body = (await res.json()) as { voices?: SharedVoice[] };
      for (const v of body.voices ?? []) {
        if (!v.voice_id || !v.public_owner_id || found.has(v.voice_id)) continue;
        if (v.free_users_allowed === false || (v.language && v.language !== language)) continue;
        const description = v.description ?? '';
        if (!isKidsVoice({ name: v.name, description: `${description} ${v.use_case ?? ''}` }))
          continue;
        found.set(v.voice_id, {
          id: v.voice_id,
          name: v.name,
          description: [description, v.gender, v.age, v.accent].filter(Boolean).join(' · '),
          previewUrl: httpsUrl(v.preview_url),
          ownerPublicId: v.public_owner_id,
          language: v.language ?? null,
        });
      }
    }
    return [...found.values()].slice(0, 24);
  }

  async addLibraryVoice(voice: LibraryVoice, signal?: AbortSignal): Promise<string> {
    let res: Response;
    try {
      res = await this.call(
        `/v1/voices/add/${encodeURIComponent(voice.ownerPublicId)}/${encodeURIComponent(voice.id)}`,
        { method: 'POST', body: JSON.stringify({ new_name: voice.name.slice(0, 100) }) },
        signal,
      );
    } catch (err) {
      // 400/403 here mostly mean the plan has no free voice slots left.
      if (err instanceof MediaProviderError && /error \((400|403)\)|rejected/.test(err.message))
        throw new MediaProviderError(
          'ElevenLabs would not add this voice (your plan may have no free voice slots left). Remove an unused voice in ElevenLabs, or pick another.',
          false,
        );
      throw err;
    }
    const body = (await res.json()) as { voice_id?: string };
    if (!body.voice_id)
      throw new MediaProviderError('The voice provider did not return the added voice', true);
    return body.voice_id;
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

interface SharedVoice {
  voice_id: string;
  public_owner_id: string;
  name: string;
  description?: string | null;
  gender?: string | null;
  age?: string | null;
  accent?: string | null;
  use_case?: string | null;
  language?: string | null;
  preview_url?: string | null;
  free_users_allowed?: boolean | null;
}

/** Sample links are shown in the browser: only plain https URLs. */
const httpsUrl = (u: string | null | undefined): string | null =>
  u && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null;

/** ElevenLabs' machine-readable error (`detail.status` or `detail.code`), or null. */
async function errorCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { detail?: { status?: unknown; code?: unknown } };
    for (const v of [body.detail?.status, body.detail?.code])
      if (typeof v === 'string' && /^[a-z_]{1,64}$/.test(v) && v !== 'unauthorized') return v;
    return null;
  } catch {
    return null;
  }
}
