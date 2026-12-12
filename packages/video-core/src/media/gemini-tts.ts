import type { SynthesisInput, Voice, VoiceAdapter } from './types.js';
import { MediaProviderError } from './types.js';
import { wavDuration } from './wav.js';

type FetchFn = typeof fetch;

/**
 * Text-to-speech models tried in order. The free tier allows only a few requests a day per model
 * (10 at the time of writing), each with its own allowance, so a used-up model hands over to the
 * next one.
 */
export const DEFAULT_GEMINI_TTS_MODELS = [
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
  'gemini-3.1-flash-tts-preview',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
];

export interface GeminiVoiceOptions {
  apiKey: string;
  /** Comma-separated model list (GEMINI_TTS_MODELS); empty means the defaults. */
  models?: string | undefined;
  baseUrl?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
  /** Clock, for tests. */
  now?: () => number;
}

/** One voice offered in the app: a Gemini prebuilt voice and how it is asked to read. */
export interface GeminiVoice extends Voice {
  /** The prebuilt voice name sent to the API. */
  geminiName: string;
  /** How to read, written as the start of the prompt ("Read this aloud …"). */
  style: string;
}

const KIDS_STYLE =
  'warmly, clearly and gently, like a friendly storyteller for young children, with natural pauses';

/** Gemini voices read English and Nepali (and many other languages) from the text itself. */
export const GEMINI_VOICES: GeminiVoice[] = [
  {
    id: 'gemini-kids-leda',
    name: 'Kids storyteller, female (Leda)',
    languages: ['en', 'ne'],
    description: 'Natural voice (Google Gemini). Youthful and warm; reads English and Nepali.',
    kids: true,
    geminiName: 'Leda',
    style: KIDS_STYLE,
  },
  {
    id: 'gemini-kids-puck',
    name: 'Kids storyteller, male (Puck)',
    languages: ['en', 'ne'],
    description: 'Natural voice (Google Gemini). Upbeat and playful; reads English and Nepali.',
    kids: true,
    geminiName: 'Puck',
    style: KIDS_STYLE,
  },
  {
    id: 'gemini-kids-achird',
    name: 'Friendly guide (Achird)',
    languages: ['en', 'ne'],
    description: 'Natural voice (Google Gemini). Friendly and bright; reads English and Nepali.',
    kids: true,
    geminiName: 'Achird',
    style: KIDS_STYLE,
  },
  {
    id: 'gemini-sulafat',
    name: 'Warm narrator, female (Sulafat)',
    languages: ['en', 'ne'],
    description: 'Natural voice (Google Gemini). Warm and calm; reads English and Nepali.',
    geminiName: 'Sulafat',
    style: 'warmly and clearly, like a narrator, with natural pauses',
  },
  {
    id: 'gemini-charon',
    name: 'Clear narrator, male (Charon)',
    languages: ['en', 'ne'],
    description: 'Natural voice (Google Gemini). Clear and informative; reads English and Nepali.',
    geminiName: 'Charon',
    style: 'clearly and confidently, like a documentary narrator',
  },
];

/**
 * The reading style for one narration. It travels as speech metadata beside the words, never in
 * the spoken text: models read any instruction placed in the text aloud.
 */
export function geminiSpeechStyle(voice: GeminiVoice, language: string, speed: number): string {
  const pace = speed < 0.95 ? '; a little slowly' : speed > 1.05 ? '; a little briskly' : '';
  // The native-accent wording comes from the Nepali rhyme tests, where Leda with it was the
  // clearest voice measured (Whisper: 31 % of letters misheard, against 44 % for Piper).
  const accent =
    language === 'ne'
      ? 'native Nepali speaker from Kathmandu with a natural Nepali accent and clear pronunciation; '
      : '';
  return `${accent}${voice.style}${pace}`;
}

/**
 * Models that take a reading style as speech metadata (the Interactions API). The others get the
 * bare words through generateContent and read them in the voice's own manner.
 */
export const takesSpeechStyle = (model: string) => /^gemini-3\.8-/.test(model);

/** A 16-bit mono PCM WAV around raw samples (Gemini returns bare L16 PCM on some models). */
export function pcmToWav(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return new Uint8Array(Buffer.concat([h, Buffer.from(pcm)]));
}

interface GeminiAudioBody {
  candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[];
  /** Interactions API: the last step holds the audio. */
  steps?: { content?: { data?: string; mime_type?: string; mimeType?: string }[] }[];
  error?: { details?: { '@type'?: string; retryDelay?: string }[] };
}

/** Seconds from a google.rpc.RetryInfo delay such as "122s". */
const retryDelaySec = (body: GeminiAudioBody | null): number | null => {
  const d = body?.error?.details?.find((x) => x['@type']?.endsWith('RetryInfo'))?.retryDelay;
  const n = d ? Number.parseFloat(d) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * Text-to-speech with Google Gemini (the same free AI Studio key as the text models). The key
 * stays server-side and errors never echo it. A model that answers "quota used up" sits out until
 * its allowance comes back and the next model in the list is used.
 */
export class GeminiVoiceAdapter implements VoiceAdapter {
  readonly provider = 'gemini';
  readonly model: string;
  private readonly models: string[];
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;
  private readonly now: () => number;
  /** Model → time (ms) until which it is skipped. */
  private readonly restingUntil = new Map<string, number>();

  constructor(private readonly opts: GeminiVoiceOptions) {
    const listed = (opts.models ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    this.models = listed.length ? listed : DEFAULT_GEMINI_TTS_MODELS;
    this.model = this.models.join(' → ');
    this.baseUrl = (opts.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(
      /\/$/,
      '',
    );
    this.fetchFn = opts.fetchFn ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  listVoices(): Promise<Voice[]> {
    return Promise.resolve(
      GEMINI_VOICES.map(({ id, name, languages, description, kids }) => ({
        id,
        name,
        languages,
        description,
        kids: !!kids,
      })),
    );
  }

  /** The chosen voice; a voice from another provider falls back to the first one. */
  static voiceFor(voiceId: string): GeminiVoice {
    return GEMINI_VOICES.find((v) => v.id === voiceId) ?? (GEMINI_VOICES[0] as GeminiVoice);
  }

  async synthesize(input: SynthesisInput, signal?: AbortSignal) {
    const voice = GeminiVoiceAdapter.voiceFor(input.voiceId);
    const style = geminiSpeechStyle(voice, input.language, input.speed);
    const request = (model: string) =>
      takesSpeechStyle(model)
        ? {
            url: `${this.baseUrl}/interactions`,
            body: JSON.stringify({
              model,
              input: [
                {
                  type: 'user_input',
                  content: [
                    {
                      type: 'text',
                      text: input.text,
                      annotations: [{ type: 'speech_metadata', style }],
                    },
                  ],
                },
              ],
              response_format: { type: 'audio' },
              generation_config: { speech_config: [{ voice: voice.geminiName }] },
            }),
          }
        : {
            url: `${this.baseUrl}/models/${encodeURIComponent(model)}:generateContent`,
            body: JSON.stringify({
              contents: [{ parts: [{ text: input.text }] }],
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: voice.geminiName } },
                },
              },
            }),
          };
    let lastError: MediaProviderError | null = null;
    for (const model of this.models) {
      if ((this.restingUntil.get(model) ?? 0) > this.now()) continue;
      const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 90_000);
      const { url, body } = request(model);
      let res: Response;
      try {
        res = await this.fetchFn(url, {
          method: 'POST',
          headers: { 'x-goog-api-key': this.opts.apiKey, 'content-type': 'application/json' },
          body,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch {
        if (signal?.aborted) throw new MediaProviderError('Voice generation was cancelled', false);
        lastError = new MediaProviderError('The voice provider could not be reached', true);
        continue;
      }
      const json = (await res.json().catch(() => null)) as GeminiAudioBody | null;
      if (res.status === 401 || res.status === 403)
        throw new MediaProviderError('The voice provider rejected the API key', false);
      if (res.status === 429) {
        // Daily allowances say when they come back (often minutes); without a hint, an hour.
        const wait = retryDelaySec(json) ?? 3600;
        this.restingUntil.set(model, this.now() + wait * 1000);
        lastError = new MediaProviderError(
          'The free voice allowance is used up for now; try again later',
          true,
        );
        continue;
      }
      if (res.status === 404 || res.status === 400) {
        // A model the key cannot use (retired, or not offered in this region): skip it for a day.
        this.restingUntil.set(model, this.now() + 24 * 3600 * 1000);
        lastError = new MediaProviderError(
          `The voice provider returned an error (${String(res.status)})`,
          false,
        );
        continue;
      }
      if (!res.ok) {
        lastError = new MediaProviderError(
          `The voice provider returned an error (${String(res.status)})`,
          res.status >= 500,
        );
        continue;
      }
      const part = json?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      const step = json?.steps?.at(-1)?.content?.find((c) => c.data);
      const data = part?.inlineData?.data ?? step?.data;
      const mime = part?.inlineData?.mimeType ?? step?.mime_type ?? step?.mimeType ?? '';
      if (!data) {
        lastError = new MediaProviderError('The voice provider returned no audio', true);
        continue;
      }
      const raw = new Uint8Array(Buffer.from(data, 'base64'));
      const rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000);
      const audio = wavDuration(raw) ? raw : pcmToWav(raw, rate);
      const durationSec = wavDuration(audio);
      if (!durationSec) {
        lastError = new MediaProviderError('The voice provider returned no audio', true);
        continue;
      }
      return { audio, mimeType: 'audio/wav', extension: 'wav', durationSec, alignment: null };
    }
    throw lastError ?? new MediaProviderError('The free voice allowance is used up for now', true);
  }
}
