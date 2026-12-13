import { AzureVoiceAdapter } from './azure.js';
import { CloudflareImageAdapter } from './cloudflare-image.js';
import { ElevenLabsVoiceAdapter } from './elevenlabs.js';
import { FallbackVoiceAdapter } from './fallback.js';
import { EspeakVoiceAdapter } from './espeak.js';
import { GeminiVoiceAdapter } from './gemini-tts.js';
import { GeminiMotionAdapter, type GeminiVideoResolution } from './gemini-video.js';
import { IllustrationImageAdapter } from './illustration.js';
import { MockImageAdapter, MockVoiceAdapter } from './mock.js';
import { OpenAiImageAdapter } from './openai-image.js';
import { FreeMotionAdapter } from '../render/free-motion.js';
import { FfmpegMockMotionAdapter } from '../render/mock-motion.js';
import {
  type ImageAdapter,
  MediaProviderError,
  type MotionAdapter,
  type SynthesisInput,
  type SynthesisResult,
  type Voice,
  type VoiceAdapter,
} from './types.js';

export interface MediaProviderConfig {
  NODE_ENV?: string | undefined;
  /**
   * Picks the voice provider when more than one is configured. Default: ElevenLabs when its key
   * is set, then Azure (free tier) when its key is set, then Gemini when its key is set, then espeak
   * in production, mock otherwise. With both Azure and Gemini keys, Azure speaks first and Gemini
   * takes over when Azure fails or its allowance is used up (`azure` or unset); `gemini` alone
   * uses only Gemini.
   */
  VOICE_PROVIDER?: string | undefined;
  /** Azure AI Speech key (free F0 tier): natural Nepali voices and kids' voices. */
  AZURE_SPEECH_KEY?: string | undefined;
  /** The Azure Speech resource's region, e.g. `centralindia`. Required with AZURE_SPEECH_KEY. */
  AZURE_SPEECH_REGION?: string | undefined;
  /** Google AI Studio key (the text models' key): natural Gemini voices, a few requests a day free. */
  GEMINI_API_KEY?: string | undefined;
  /** Comma-separated Gemini text-to-speech models, tried in order. Empty: the defaults. */
  GEMINI_TTS_MODELS?: string | undefined;
  /**
   * No longer used: stock photos were removed (owner rule: original pictures only). Any value,
   * including the old `openverse`, now means the in-house illustrations.
   */
  STOCK_IMAGE_PROVIDER?: string | undefined;
  ELEVENLABS_API_KEY?: string | undefined;
  ELEVENLABS_MODEL?: string | undefined;
  IMAGE_PROVIDER?: string | undefined;
  IMAGE_PROVIDER_API_KEY?: string | undefined;
  IMAGE_MODEL?: string | undefined;
  /** Free original pictures (FLUX on Cloudflare Workers AI): both set → used unless OpenAI is chosen. */
  CLOUDFLARE_ACCOUNT_ID?: string | undefined;
  CLOUDFLARE_API_TOKEN?: string | undefined;
  /**
   * Scene animation. `free`: "living picture" clips made on the worker with FFmpeg (no key, no
   * cost; camera, sway and light move, characters do not). `gemini`: Google's video model (Gemini
   * Omni Flash, as in Google Vids) with GEMINI_API_KEY, paid tier only. `mock`: development
   * stand-in. Unset: no animation mode (template motion only).
   */
  MOTION_PROVIDER?: string | undefined;
  /** Google video model for MOTION_PROVIDER=gemini. Empty: gemini-omni-1.2-flash. */
  GEMINI_VIDEO_MODEL?: string | undefined;
  /** `360p` (cheapest), `720p` (default) or `1080p`. */
  GEMINI_VIDEO_RESOLUTION?: GeminiVideoResolution | undefined;
}

export interface MediaAdapters {
  voice: VoiceAdapter;
  image: ImageAdapter;
  /** Image-to-video. Null when none is configured: scenes then use template motion (pan/zoom). */
  motion: MotionAdapter | null;
}

/**
 * Paid providers when their keys are set. Pictures: OpenAI with its key, else free original FLUX
 * pictures on Cloudflare with an account ID and token. Without keys, production uses the free ones
 * (espeak-ng voice, in-house original illustrations) and development uses deterministic mocks.
 * Nothing is ever taken from stock or public domain libraries.
 */
export function createMediaAdapters(
  c: MediaProviderConfig,
  hooks: { onVoiceFallback?: (from: string, to: string, reason: string) => void } = {},
): MediaAdapters {
  const production = c.NODE_ENV === 'production';
  const openaiImages = (c.IMAGE_PROVIDER ?? 'openai') === 'openai' && !!c.IMAGE_PROVIDER_API_KEY;
  const cloudflare =
    !openaiImages &&
    !!c.CLOUDFLARE_ACCOUNT_ID &&
    !!c.CLOUDFLARE_API_TOKEN &&
    (c.IMAGE_PROVIDER === undefined ||
      c.IMAGE_PROVIDER === 'cloudflare' ||
      c.IMAGE_PROVIDER === 'openai');
  const illustration =
    c.IMAGE_PROVIDER === 'illustration' ||
    c.IMAGE_PROVIDER === 'openverse' ||
    !!c.STOCK_IMAGE_PROVIDER ||
    production;
  return {
    voice: createVoiceAdapter(c, production, hooks.onVoiceFallback),
    image: openaiImages
      ? new OpenAiImageAdapter({ apiKey: c.IMAGE_PROVIDER_API_KEY ?? '', model: c.IMAGE_MODEL })
      : cloudflare
        ? new CloudflareImageAdapter({
            accountId: c.CLOUDFLARE_ACCOUNT_ID ?? '',
            apiToken: c.CLOUDFLARE_API_TOKEN ?? '',
            model: c.IMAGE_MODEL,
          })
        : illustration
          ? new IllustrationImageAdapter()
          : new MockImageAdapter(),
    motion: createMotionAdapter(c),
  };
}

function createMotionAdapter(c: MediaProviderConfig): MotionAdapter | null {
  if (c.MOTION_PROVIDER === 'free') return new FreeMotionAdapter();
  if (c.MOTION_PROVIDER === 'mock') return new FfmpegMockMotionAdapter();
  if (c.MOTION_PROVIDER === 'gemini' && c.GEMINI_API_KEY)
    return new GeminiMotionAdapter({
      apiKey: c.GEMINI_API_KEY,
      model: c.GEMINI_VIDEO_MODEL,
      resolution: c.GEMINI_VIDEO_RESOLUTION,
    });
  return null;
}

function createVoiceAdapter(
  c: MediaProviderConfig,
  production: boolean,
  onFallback?: (from: string, to: string, reason: string) => void,
): VoiceAdapter {
  const chosen = chooseVoiceAdapter(c, production, onFallback);
  // In production the offline espeak-ng voice is always the last resort: a natural voice whose
  // free allowance is used up (Gemini allows about 10 requests a day, one per scene) or that is
  // down then gives a plainer voice instead of failing the whole video.
  if (!production || chosen instanceof EspeakVoiceAdapter) return chosen;
  return new LastResortVoiceAdapter(chosen, new EspeakVoiceAdapter(), onFallback);
}

/**
 * The chosen voice provider, with espeak-ng reading only when it fails. Its name, voice list and
 * library stay the chosen provider's, so nothing else in the app changes; a result read by the
 * last resort says so (provider "espeak"), and the fallback hook is told why.
 */
export class LastResortVoiceAdapter implements VoiceAdapter {
  readonly provider: string;
  readonly model: string;
  readonly findKidsVoices?: VoiceAdapter['findKidsVoices'];
  readonly addLibraryVoice?: VoiceAdapter['addLibraryVoice'];

  constructor(
    private readonly main: VoiceAdapter,
    private readonly last: VoiceAdapter,
    private readonly onFallback?: (from: string, to: string, reason: string) => void,
  ) {
    this.provider = main.provider;
    this.model = main.model;
    if (main.findKidsVoices) this.findKidsVoices = main.findKidsVoices.bind(main);
    if (main.addLibraryVoice) this.addLibraryVoice = main.addLibraryVoice.bind(main);
  }

  listVoices(signal?: AbortSignal): Promise<Voice[]> {
    return this.main.listVoices(signal);
  }

  async synthesize(input: SynthesisInput, signal?: AbortSignal): Promise<SynthesisResult> {
    try {
      return await this.main.synthesize(input, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      const reason = err instanceof MediaProviderError ? err.message : 'unexpected error';
      this.onFallback?.(this.main.provider, this.last.provider, reason);
      try {
        const r = await this.last.synthesize(input, signal);
        return { ...r, provider: this.last.provider, model: this.last.model };
      } catch {
        throw err;
      }
    }
  }
}

function chooseVoiceAdapter(
  c: MediaProviderConfig,
  production: boolean,
  onFallback?: (from: string, to: string, reason: string) => void,
): VoiceAdapter {
  const azure =
    c.AZURE_SPEECH_KEY && c.AZURE_SPEECH_REGION
      ? () =>
          new AzureVoiceAdapter({
            apiKey: c.AZURE_SPEECH_KEY ?? '',
            region: c.AZURE_SPEECH_REGION ?? '',
          })
      : null;
  const elevenlabs = c.ELEVENLABS_API_KEY
    ? () =>
        new ElevenLabsVoiceAdapter({
          apiKey: c.ELEVENLABS_API_KEY ?? '',
          model: c.ELEVENLABS_MODEL,
        })
    : null;
  const gemini = c.GEMINI_API_KEY
    ? () => new GeminiVoiceAdapter({ apiKey: c.GEMINI_API_KEY ?? '', models: c.GEMINI_TTS_MODELS })
    : null;
  const azureThenGemini = () =>
    azure && gemini
      ? new FallbackVoiceAdapter([azure(), gemini()], onFallback ? { onFallback } : {})
      : azure
        ? azure()
        : null;
  if (c.VOICE_PROVIDER === 'azure' && azure) return azureThenGemini() ?? azure();
  if (c.VOICE_PROVIDER === 'gemini' && gemini) return gemini();
  if (c.VOICE_PROVIDER === 'elevenlabs' && elevenlabs) return elevenlabs();
  if (c.VOICE_PROVIDER === 'espeak') return new EspeakVoiceAdapter();
  if (elevenlabs) return elevenlabs();
  const free = azureThenGemini();
  if (free) return free;
  if (gemini) return gemini();
  return production ? new EspeakVoiceAdapter() : new MockVoiceAdapter();
}
