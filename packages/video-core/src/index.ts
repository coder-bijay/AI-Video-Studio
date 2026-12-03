import { DEFAULT_VIDEO_OUTPUT, type VideoOutputSettings } from '@uvs/shared-types';

export { DEFAULT_VIDEO_OUTPUT, type VideoOutputSettings };

/** Text-to-speech adapter (ElevenLabs in production, mock in tests). */
export interface VoiceAdapter {
  readonly provider: string;
  synthesize(input: {
    text: string;
    voiceId: string;
    language: string;
  }): Promise<{ audio: Uint8Array; mimeType: string }>;
}

export interface ImageAdapter {
  readonly provider: string;
  generate(input: {
    prompt: string;
    width: number;
    height: number;
  }): Promise<{ image: Uint8Array; mimeType: string }>;
}
