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
  /** Meant for children's videos (kid characters, kids' storytellers); grouped first. */
  kids?: boolean;
  /** A free sample to listen to, when the provider has one. */
  previewUrl?: string | null;
}

/** A voice from the provider's shared library: usable for narration once added to the account. */
export interface LibraryVoice {
  id: string;
  name: string;
  description: string;
  previewUrl: string | null;
  /** The library owner's public id, needed to add the voice. */
  ownerPublicId: string;
  language: string | null;
}

/** Names, descriptions and labels of voices made for children's content. */
const KIDS_WORDS =
  /\b(kids?|child(ren)?|children's|cartoon|bedtime|toddlers?|nursery|preschool|storyteller)\b/i;

/** True for a voice meant for children's videos, judged from its name, description and labels. */
export function isKidsVoice(v: { name: string; description?: string | null }): boolean {
  return KIDS_WORDS.test(`${v.name} ${v.description ?? ''}`);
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
  /** Set when a backup provider spoke instead of the adapter's first choice. */
  provider?: string;
  model?: string;
  /** The voice that actually spoke, when a backup provider used its closest twin. */
  voiceId?: string;
}

/** Text-to-speech adapter (ElevenLabs in production, mock in tests and local runs). */
export interface VoiceAdapter {
  readonly provider: string;
  readonly model: string;
  listVoices(signal?: AbortSignal): Promise<Voice[]>;
  synthesize(input: SynthesisInput, signal?: AbortSignal): Promise<SynthesisResult>;
  /** Kids' voices in the provider's shared library for a language, free to use, when it has one. */
  findKidsVoices?(language: string, signal?: AbortSignal): Promise<LibraryVoice[]>;
  /** Adds a library voice to the account; returns the voice id to narrate with. */
  addLibraryVoice?(voice: LibraryVoice, signal?: AbortSignal): Promise<string>;
}

export interface ImageInput {
  prompt: string;
  width: number;
  height: number;
  /** Same seed and prompt → a similar picture; one seed per project keeps a consistent look. */
  seed?: number | undefined;
  /**
   * How the video's characters look ("Ginger Cat: a soft, fluffy ginger cat"). Drawn
   * illustrations take their colours from it, so a character keeps one colour in every scene.
   */
  look?: string | undefined;
  /** Character reference pictures to keep characters the same across scenes (models that support it). */
  references?: { image: Uint8Array; mimeType: string }[] | undefined;
}

export interface ImageResult {
  image: Uint8Array;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  /** Credit line for public domain stock images (shown in the library and post credits). */
  attribution?: string | undefined;
  /** Where a stock image came from. */
  sourceUrl?: string | undefined;
}

export interface ImageAdapter {
  readonly provider: string;
  readonly model: string;
  /** How many reference pictures the model can follow; 0 or unset when it cannot. */
  readonly maxReferences?: number;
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
