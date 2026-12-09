/** Character timings from a TTS provider, used to time subtitles precisely. */
export interface Alignment {
  characters: string[];
  starts: number[];
  ends: number[];
}

export interface Voice {
  id: string;
  name: string;
  languages: string[];
  description: string;
}

export interface SynthesisInput {
  text: string;
  voiceId: string;
  language: string;
  /** 0.7–1.2; 1 is the provider's normal pace. */
  speed: number;
}

export interface SynthesisResult {
  audio: Uint8Array;
  mimeType: string;
  extension: string;
  durationSec: number;
  alignment: Alignment | null;
}

/** Text-to-speech adapter (ElevenLabs in production, mock in tests and local runs). */
export interface VoiceAdapter {
  readonly provider: string;
  readonly model: string;
  listVoices(signal?: AbortSignal): Promise<Voice[]>;
  synthesize(input: SynthesisInput, signal?: AbortSignal): Promise<SynthesisResult>;
}

export interface ImageInput {
  prompt: string;
  width: number;
  height: number;
}

export interface ImageResult {
  image: Uint8Array;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  /** Credit line for openly licensed stock images (shown in the library and post credits). */
  attribution?: string | undefined;
  /** Where a stock image came from. */
  sourceUrl?: string | undefined;
}

export interface ImageAdapter {
  readonly provider: string;
  readonly model: string;
  generate(input: ImageInput, signal?: AbortSignal): Promise<ImageResult>;
}

/** Image-to-video (AI animation). Optional: without one, the renderer animates stills with pan/zoom. */
export interface MotionAdapter {
  readonly provider: string;
  readonly model: string;
  animate(
    input: { image: Uint8Array; mimeType: string; prompt: string; durationSec: number },
    signal?: AbortSignal,
  ): Promise<{ video: Uint8Array; mimeType: string; extension: string; durationSec: number }>;
}

/** A provider failure that is safe to show (no secrets, no raw provider bodies). */
export class MediaProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'MediaProviderError';
  }
}
