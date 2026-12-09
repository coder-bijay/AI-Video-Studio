import { ElevenLabsVoiceAdapter } from './elevenlabs.js';
import { EspeakVoiceAdapter } from './espeak.js';
import { MockImageAdapter, MockVoiceAdapter } from './mock.js';
import { OpenAiImageAdapter } from './openai-image.js';
import { OpenverseImageAdapter } from './openverse.js';
import { FfmpegMockMotionAdapter } from '../render/mock-motion.js';
import type { ImageAdapter, MotionAdapter, VoiceAdapter } from './types.js';

export interface MediaProviderConfig {
  NODE_ENV?: string | undefined;
  /** `espeak`: free offline voice. Default without an ElevenLabs key: espeak in production, mock otherwise. */
  VOICE_PROVIDER?: string | undefined;
  /** `openverse` (or IMAGE_PROVIDER=openverse): public domain photos (CC0 / public domain mark), no key needed. */
  STOCK_IMAGE_PROVIDER?: string | undefined;
  ELEVENLABS_API_KEY?: string | undefined;
  ELEVENLABS_MODEL?: string | undefined;
  IMAGE_PROVIDER?: string | undefined;
  IMAGE_PROVIDER_API_KEY?: string | undefined;
  IMAGE_MODEL?: string | undefined;
  /** `mock`: FFmpeg stand-in for image-to-video. Unset: no AI animation (template motion only). */
  MOTION_PROVIDER?: string | undefined;
}

export interface MediaAdapters {
  voice: VoiceAdapter;
  image: ImageAdapter;
  /** Image-to-video. Null when none is configured: scenes then use template motion (pan/zoom). */
  motion: MotionAdapter | null;
}

/**
 * Paid providers when their keys are set. Without keys, production uses the free ones (espeak-ng
 * voice, Openverse photos) and development uses deterministic mocks.
 */
export function createMediaAdapters(c: MediaProviderConfig): MediaAdapters {
  const production = c.NODE_ENV === 'production';
  const openaiImages = (c.IMAGE_PROVIDER ?? 'openai') === 'openai' && !!c.IMAGE_PROVIDER_API_KEY;
  const openverse =
    c.IMAGE_PROVIDER === 'openverse' || c.STOCK_IMAGE_PROVIDER === 'openverse' || production;
  return {
    voice: c.ELEVENLABS_API_KEY
      ? new ElevenLabsVoiceAdapter({ apiKey: c.ELEVENLABS_API_KEY, model: c.ELEVENLABS_MODEL })
      : c.VOICE_PROVIDER === 'espeak' || production
        ? new EspeakVoiceAdapter()
        : new MockVoiceAdapter(),
    image: openaiImages
      ? new OpenAiImageAdapter({ apiKey: c.IMAGE_PROVIDER_API_KEY ?? '', model: c.IMAGE_MODEL })
      : openverse
        ? new OpenverseImageAdapter()
        : new MockImageAdapter(),
    motion: c.MOTION_PROVIDER === 'mock' ? new FfmpegMockMotionAdapter() : null,
  };
}
