import { ElevenLabsVoiceAdapter } from './elevenlabs.js';
import { MockImageAdapter, MockVoiceAdapter } from './mock.js';
import { OpenAiImageAdapter } from './openai-image.js';
import { FfmpegMockMotionAdapter } from '../render/mock-motion.js';
import type { ImageAdapter, MotionAdapter, VoiceAdapter } from './types.js';

export interface MediaProviderConfig {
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

/** Real providers when keys are configured; deterministic mocks otherwise (tests, local runs). */
export function createMediaAdapters(c: MediaProviderConfig): MediaAdapters {
  return {
    voice: c.ELEVENLABS_API_KEY
      ? new ElevenLabsVoiceAdapter({ apiKey: c.ELEVENLABS_API_KEY, model: c.ELEVENLABS_MODEL })
      : new MockVoiceAdapter(),
    image:
      c.IMAGE_PROVIDER_API_KEY && (c.IMAGE_PROVIDER ?? 'openai') === 'openai'
        ? new OpenAiImageAdapter({ apiKey: c.IMAGE_PROVIDER_API_KEY, model: c.IMAGE_MODEL })
        : new MockImageAdapter(),
    motion: c.MOTION_PROVIDER === 'mock' ? new FfmpegMockMotionAdapter() : null,
  };
}
