import { sniffMime } from './sniff.js';
import type { ImageAdapter, ImageInput, ImageResult } from './types.js';
import { MediaProviderError } from './types.js';

/**
 * Models this adapter may use. Both have open weights under Apache 2.0, so pictures can be used
 * commercially. FLUX.2 [klein] 9B and [dev] are left out on purpose: their licence is non-commercial.
 */
export const CLOUDFLARE_IMAGE_MODELS = ['flux-2-klein-4b', 'flux-1-schnell'] as const;
export type CloudflareImageModel = (typeof CLOUDFLARE_IMAGE_MODELS)[number];
const DEFAULT_MODEL: CloudflareImageModel = 'flux-2-klein-4b';

/** "@cf/black-forest-labs/flux-1-schnell" or "flux-1-schnell"; anything else → the default. */
export function cloudflareModel(model: string | undefined | null): CloudflareImageModel {
  const bare = (model ?? '').replace(/^@cf\/black-forest-labs\//, '');
  return (CLOUDFLARE_IMAGE_MODELS as readonly string[]).includes(bare)
    ? (bare as CloudflareImageModel)
    : DEFAULT_MODEL;
}

/** Longest side of a generated picture. 576×1024 costs 4 tiles: about 95 pictures a day for free. */
const MAX_SIDE = 1024;
/** Cloudflare refuses reference pictures of 512×512 or more. */
export const REFERENCE_SIDE = 448;

/** The output size: the asked aspect ratio, longest side 1024 at most, multiples of 16, 256 at least. */
export function cloudflareSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height, 1));
  const fit = (v: number) => Math.min(1920, Math.max(256, Math.round((v * scale) / 16) * 16));
  return { width: fit(width), height: fit(height) };
}

export interface CloudflareImageOptions {
  accountId: string;
  apiToken: string;
  model?: string | undefined;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

interface CloudflareBody {
  success?: boolean;
  result?: { image?: string } | null;
  errors?: { code?: number; message?: string }[];
}

/**
 * Original pictures from FLUX on Cloudflare Workers AI (free: 10,000 Neurons a day, no card).
 * FLUX.2 [klein] 4B follows up to 4 reference pictures, which keeps characters the same across
 * scenes, and takes a seed and the video's aspect ratio. FLUX.1 [schnell] makes square pictures only.
 */
export class CloudflareImageAdapter implements ImageAdapter {
  readonly provider = 'cloudflare';
  readonly model: CloudflareImageModel;
  readonly maxReferences: number;

  constructor(private readonly opts: CloudflareImageOptions) {
    this.model = cloudflareModel(opts.model);
    this.maxReferences = this.model === 'flux-2-klein-4b' ? 4 : 0;
  }

  async generate(input: ImageInput, signal?: AbortSignal): Promise<ImageResult> {
    const klein = this.model === 'flux-2-klein-4b';
    const size = klein ? cloudflareSize(input.width, input.height) : { width: 1024, height: 1024 };
    const prompt = input.prompt.slice(0, 2048);
    let body: FormData | string;
    const headers: Record<string, string> = { authorization: `Bearer ${this.opts.apiToken}` };
    if (klein) {
      // klein only takes multipart form data, even for a prompt alone.
      const form = new FormData();
      form.append('prompt', prompt);
      form.append('width', String(size.width));
      form.append('height', String(size.height));
      if (input.seed !== undefined) form.append('seed', String(input.seed));
      (input.references ?? []).slice(0, this.maxReferences).forEach((r, i) => {
        form.append(`input_image_${String(i)}`, new Blob([r.image], { type: r.mimeType }));
      });
      body = form;
    } else {
      headers['content-type'] = 'application/json';
      body = JSON.stringify({ prompt, steps: 4 });
    }

    const base = (this.opts.baseUrl ?? 'https://api.cloudflare.com/client/v4').replace(/\/$/, '');
    const url = `${base}/accounts/${encodeURIComponent(this.opts.accountId)}/ai/run/@cf/black-forest-labs/${this.model}`;
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 120_000);
    let res: Response;
    try {
      res = await (this.opts.fetchFn ?? fetch)(url, {
        method: 'POST',
        headers,
        body,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new MediaProviderError('The image provider could not be reached', true);
    }
    const json = (await res.json().catch(() => ({}))) as CloudflareBody;
    const codes = (json.errors ?? []).map((e) => e.code);
    if (!res.ok || json.success === false) {
      // 4006: the account's free daily allowance is used up (resets at 00:00 UTC).
      if (codes.includes(4006))
        throw new MediaProviderError(
          "Today's free image allowance (Cloudflare) is used up; it renews at 00:00 UTC",
          false,
        );
      if (res.status === 401 || res.status === 403)
        throw new MediaProviderError(
          'The image provider refused the Cloudflare account ID or API token',
          false,
        );
      throw new MediaProviderError(
        res.status === 400
          ? 'The image provider refused this prompt'
          : `The image provider returned an error (${String(res.status)})`,
        res.status === 429 || res.status >= 500,
      );
    }
    const b64 = json.result?.image;
    if (!b64) throw new MediaProviderError('The image provider returned no image', true);
    const image = new Uint8Array(Buffer.from(b64, 'base64'));
    const mime = sniffMime(image);
    if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp')
      throw new MediaProviderError('The image provider returned an unreadable image', true);
    return {
      image,
      mimeType: mime,
      extension: mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg',
      width: size.width,
      height: size.height,
    };
  }
}
