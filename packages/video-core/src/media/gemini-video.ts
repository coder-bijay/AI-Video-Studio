import type { MotionAdapter } from './types.js';
import { MediaProviderError } from './types.js';

type FetchFn = typeof fetch;

/** Google's video model on the Gemini API (the model behind Google Vids clips). Paid tier only. */
export const DEFAULT_GEMINI_VIDEO_MODEL = 'gemini-omni-1.2-flash';

export type GeminiVideoResolution = '360p' | '720p' | '1080p';

export interface GeminiMotionOptions {
  apiKey: string;
  /** GEMINI_VIDEO_MODEL; empty means the default. */
  model?: string | undefined;
  /** 360p costs about a third of 720p (the default). */
  resolution?: GeminiVideoResolution | undefined;
  /** The videos are shorts, so portrait by default; each format is cropped from this clip. */
  aspectRatio?: '9:16' | '16:9';
  baseUrl?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
}

/** The model makes clips of 3 to 15 whole seconds. */
export const geminiClipSeconds = (durationSec: number) =>
  Math.min(15, Math.max(3, Math.ceil(durationSec)));

/**
 * What the model is asked to do with one scene's still. The picture is ours (generated for this
 * project), so the clip must stay true to it and add nothing borrowed: no text, logos or new
 * characters. The clip's own sound is dropped when scenes are rendered; narration comes from the
 * voice provider.
 */
export function geminiMotionPrompt(motionPrompt: string): string {
  const move = motionPrompt.trim() || 'gentle, slow camera movement';
  return [
    `Animate this picture into a short, smooth video clip. Motion: ${move}.`,
    'Keep the characters, colours and art style exactly as in the picture, and start from it as the first frame.',
    'Add gentle, natural movement to the characters and scene.',
    'Do not add any text, captions, logos, watermarks or new characters. No talking.',
  ].join(' ');
}

interface InteractionBody {
  status?: string;
  steps?: { type?: string; content?: { type?: string; mime_type?: string; data?: string }[] }[];
  error?: { message?: string; status?: string };
}

/**
 * Image-to-video with Google's Gemini Omni Flash on the Gemini API (Interactions API), using the
 * same AI Studio key as the text models and voices. Each scene's original still becomes a short
 * animated clip. The API has no free tier for video: the key's project needs billing enabled
 * (about $0.07 a second at 720p, $0.023 at 360p, at the time of writing).
 */
export class GeminiMotionAdapter implements MotionAdapter {
  readonly provider = 'gemini';
  readonly model: string;
  private readonly baseUrl: string;
  private readonly fetchFn: FetchFn;

  constructor(private readonly opts: GeminiMotionOptions) {
    this.model = opts.model?.trim() || DEFAULT_GEMINI_VIDEO_MODEL;
    this.baseUrl = (opts.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(
      /\/$/,
      '',
    );
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  async animate(
    input: { image: Uint8Array; mimeType: string; prompt: string; durationSec: number },
    signal?: AbortSignal,
  ) {
    const seconds = geminiClipSeconds(input.durationSec);
    // A clip takes a minute or more to make.
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 6 * 60_000);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/interactions`, {
        method: 'POST',
        headers: { 'x-goog-api-key': this.opts.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          input: [
            {
              type: 'image',
              data: Buffer.from(input.image).toString('base64'),
              mime_type: input.mimeType,
            },
            { type: 'text', text: geminiMotionPrompt(input.prompt) },
          ],
          response_format: {
            type: 'video',
            aspect_ratio: this.opts.aspectRatio ?? '9:16',
            duration: `${String(seconds)}s`,
            resolution: this.opts.resolution ?? '720p',
          },
        }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      if (signal?.aborted) throw new MediaProviderError('Animation was cancelled', false);
      if (timeout.aborted)
        throw new MediaProviderError('Google video generation took too long; try again', true);
      throw new MediaProviderError('Google video generation could not be reached', true);
    }
    const json = (await res.json().catch(() => null)) as InteractionBody | null;
    if (res.status === 401 || res.status === 403)
      throw new MediaProviderError('Google video generation rejected the Gemini API key', false);
    if (res.status === 429)
      throw new MediaProviderError(
        'Google video generation is busy or its allowance is used up; try again later',
        true,
      );
    if (res.status === 400 || res.status === 404) {
      const msg = (json?.error?.message ?? '').toLowerCase();
      const billing = /billing|free tier|paid tier|not available/.test(msg);
      throw new MediaProviderError(
        billing
          ? 'Google video generation needs billing turned on for the Gemini API key (it has no free tier)'
          : json?.error?.status === 'INVALID_ARGUMENT' && /safety|policy|blocked/.test(msg)
            ? 'Google declined to animate this picture; try another picture or template motion'
            : `Google video generation refused the request (model ${this.model})`,
        false,
      );
    }
    if (!res.ok)
      throw new MediaProviderError(
        `Google video generation failed (HTTP ${String(res.status)})`,
        res.status >= 500,
      );
    const video = (json?.steps ?? [])
      .filter((s) => !s.type || s.type === 'model_output')
      .flatMap((s) => s.content ?? [])
      .find((c) => c.type === 'video' && c.data);
    if (!video?.data)
      throw new MediaProviderError(
        json?.status && json.status !== 'completed'
          ? 'Google video generation did not finish; try again'
          : 'Google returned no video for this picture; try another picture or template motion',
        json?.status !== undefined && json.status !== 'completed',
      );
    return {
      video: new Uint8Array(Buffer.from(video.data, 'base64')),
      mimeType: video.mime_type ?? 'video/mp4',
      extension: 'mp4',
      durationSec: seconds,
    };
  }
}
