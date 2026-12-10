import type { SynthesisInput, Voice, VoiceAdapter } from './types.js';
import { MediaProviderError } from './types.js';
import { wavDuration } from './wav.js';

type FetchFn = typeof fetch;

export interface AzureSpeechOptions {
  apiKey: string;
  /** The Speech resource's region, e.g. `centralindia` or `eastus`. */
  region: string;
  /** Overrides the regional endpoint (tests). */
  baseUrl?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
}

/** One voice offered in the app: an Azure neural voice, optionally tuned to sound like a child. */
export interface AzureVoice extends Voice {
  /** The Azure voice name sent in SSML. */
  azureName: string;
  /** The voice's own locale (its accent). */
  locale: string;
  /** SSML prosody pitch, e.g. `+30%`; raised to make an adult voice sound like a child. */
  pitch?: string;
  /** Pace multiplier applied on top of the user's chosen speed. */
  pace?: number;
}

/**
 * Azure neural voices, free tier (F0: 0.5 million characters a month). The Nepali voices read
 * Nepali natively and English with a Nepali accent; the kids' entries raise their pitch and pace
 * a little to sound like a child. en-US-AnaNeural is a real child's voice (English).
 */
export const AZURE_VOICES: AzureVoice[] = [
  {
    id: 'azure-ne-kid-girl',
    name: 'Nepali kid, girl',
    languages: ['ne', 'en'],
    description:
      'Free natural voice (Azure). Child-like Nepali girl; English with a Nepali accent.',
    kids: true,
    azureName: 'ne-NP-HemkalaNeural',
    locale: 'ne-NP',
    pitch: '+25%',
    pace: 1.05,
  },
  {
    id: 'azure-ne-kid-boy',
    name: 'Nepali kid, boy',
    languages: ['ne', 'en'],
    description: 'Free natural voice (Azure). Child-like Nepali boy; English with a Nepali accent.',
    kids: true,
    azureName: 'ne-NP-SagarNeural',
    locale: 'ne-NP',
    pitch: '+40%',
    pace: 1.08,
  },
  {
    id: 'azure-en-kid-girl',
    name: 'English kid, girl',
    languages: ['en'],
    description: "Free natural voice (Azure). A real child's voice, American English.",
    kids: true,
    azureName: 'en-US-AnaNeural',
    locale: 'en-US',
  },
  {
    id: 'azure-ne-female',
    name: 'Nepali storyteller, female',
    languages: ['ne', 'en'],
    description: 'Free natural voice (Azure). Nepali; English with a Nepali accent.',
    azureName: 'ne-NP-HemkalaNeural',
    locale: 'ne-NP',
  },
  {
    id: 'azure-ne-male',
    name: 'Nepali storyteller, male',
    languages: ['ne', 'en'],
    description: 'Free natural voice (Azure). Nepali; English with a Nepali accent.',
    azureName: 'ne-NP-SagarNeural',
    locale: 'ne-NP',
  },
];

const xmlEscape = (s: string) =>
  s.replace(/[<>&'"]/g, (c) =>
    c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c === "'" ? '&apos;' : '&quot;',
  );

/** The SSML for one narration: voice, pitch and pace; the text is escaped, never markup. */
export function azureSsml(voice: AzureVoice, text: string, speed: number): string {
  const pace = Math.min(1.2, Math.max(0.7, speed)) * (voice.pace ?? 1);
  const rate = `${pace >= 1 ? '+' : ''}${String(Math.round((pace - 1) * 100))}%`;
  const pitch = voice.pitch ?? '+0%';
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.locale}">` +
    `<voice name="${voice.azureName}"><prosody rate="${rate}" pitch="${pitch}">` +
    `${xmlEscape(text)}</prosody></voice></speak>`
  );
}

/** Text-to-speech with Azure AI Speech (REST). The key stays server-side; errors are safe. */
export class AzureVoiceAdapter implements VoiceAdapter {
  readonly provider = 'azure';
  readonly model = 'azure-neural';
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;

  constructor(private readonly opts: AzureSpeechOptions) {
    this.baseUrl = opts.baseUrl ?? `https://${opts.region}.tts.speech.microsoft.com`;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  listVoices(): Promise<Voice[]> {
    return Promise.resolve(
      AZURE_VOICES.map(({ id, name, languages, description, kids }) => ({
        id,
        name,
        languages,
        description,
        kids: !!kids,
      })),
    );
  }

  /** The chosen voice; a voice from another provider falls back to the first one for the language. */
  static voiceFor(voiceId: string, language: string): AzureVoice {
    return (
      AZURE_VOICES.find((v) => v.id === voiceId) ??
      AZURE_VOICES.find((v) => v.languages.includes(language)) ??
      (AZURE_VOICES[0] as AzureVoice)
    );
  }

  async synthesize(input: SynthesisInput, signal?: AbortSignal) {
    const voice = AzureVoiceAdapter.voiceFor(input.voiceId, input.language);
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 60_000);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/cognitiveservices/v1`, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': this.opts.apiKey,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm',
          'User-Agent': 'ai-video-studio',
        },
        body: azureSsml(voice, input.text, input.speed),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new MediaProviderError('The voice provider could not be reached', true);
    }
    if (!res.ok) {
      throw new MediaProviderError(
        res.status === 401 || res.status === 403
          ? 'The voice provider rejected the API key'
          : res.status === 429
            ? 'The free voice allowance is used up for now; try again later'
            : `The voice provider returned an error (${String(res.status)})`,
        res.status === 429 || res.status >= 500,
      );
    }
    const audio = new Uint8Array(await res.arrayBuffer());
    const durationSec = wavDuration(audio);
    if (!durationSec) throw new MediaProviderError('The voice provider returned no audio', true);
    return { audio, mimeType: 'audio/wav', extension: 'wav', durationSec, alignment: null };
  }
}
