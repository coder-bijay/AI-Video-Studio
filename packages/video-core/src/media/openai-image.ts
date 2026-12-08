import type { ImageAdapter, ImageInput } from './types.js';
import { MediaProviderError } from './types.js';

export interface OpenAiImageOptions {
  apiKey: string;
  model?: string | undefined;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** Image generation through the OpenAI Images API (P08-BE-03). Portrait output for 9:16 video. */
export class OpenAiImageAdapter implements ImageAdapter {
  readonly provider = 'openai';
  readonly model: string;

  constructor(private readonly opts: OpenAiImageOptions) {
    this.model = opts.model || 'gpt-image-1';
  }

  async generate(input: ImageInput, signal?: AbortSignal) {
    const portrait = input.height > input.width;
    const size = portrait ? '1024x1536' : input.height === input.width ? '1024x1024' : '1536x1024';
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 120_000);
    let res: Response;
    try {
      res = await (this.opts.fetchFn ?? fetch)(
        `${this.opts.baseUrl ?? 'https://api.openai.com'}/v1/images/generations`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.opts.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ model: this.model, prompt: input.prompt, size, n: 1 }),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        },
      );
    } catch {
      throw new MediaProviderError('The image provider could not be reached', true);
    }
    if (!res.ok)
      throw new MediaProviderError(
        res.status === 400
          ? 'The image provider refused this prompt'
          : `The image provider returned an error (${String(res.status)})`,
        res.status === 429 || res.status >= 500,
      );
    const body = (await res.json()) as { data?: { b64_json?: string }[] };
    const b64 = body.data?.[0]?.b64_json;
    if (!b64) throw new MediaProviderError('The image provider returned no image', true);
    const [width, height] = size.split('x').map(Number) as [number, number];
    return {
      image: new Uint8Array(Buffer.from(b64, 'base64')),
      mimeType: 'image/png',
      extension: 'png',
      width,
      height,
    };
  }
}
