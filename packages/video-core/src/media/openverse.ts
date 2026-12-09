import { MockImageAdapter } from './mock.js';
import { sniffMime } from './sniff.js';
import type { ImageAdapter, ImageInput, ImageResult } from './types.js';
import { MediaProviderError } from './types.js';

export interface OpenverseOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  userAgent?: string;
}

interface OpenverseImage {
  id: string;
  width?: number | null;
  height?: number | null;
  attribution?: string | null;
  license?: string;
  license_url?: string | null;
  foreign_landing_url?: string | null;
}

/** Words that describe style or framing, not what is in the picture. */
const STOP = new Set(
  (
    'a an the and or of to in on at for with by from as is are be this that these those its it ' +
    'into over under near about very some any each every one two three image photo picture ' +
    'illustration drawing render style cinematic realistic photorealistic detailed high quality ' +
    'portrait landscape vertical horizontal shot close closeup wide view scene background ' +
    'soft warm cool bright dark light colorful colourful vivid lighting mood beautiful ' +
    'showing shows show depicting featuring simple clean modern minimal 4k 8k hd'
  ).split(' '),
);

/** A short search phrase from an image prompt ("A close-up photo of a red fox in snow" → "red fox snow"). */
export function keywordsOf(prompt: string, max = 4): string[] {
  const words = prompt
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d/.test(w));
  return [...new Set(words)].slice(0, max);
}

/** Licenses no one can claim: CC0 and the public domain mark (owner rule: nothing claimable). */
export const PUBLIC_DOMAIN_LICENSES = ['cc0', 'pdm'] as const;
const isPublicDomain = (license: string | undefined) =>
  (PUBLIC_DOMAIN_LICENSES as readonly string[]).includes((license ?? '').toLowerCase());

/**
 * Public domain photos from Openverse (free, no key): CC0 or the public domain mark only, so
 * nothing in a video can be claimed. Flickr is left out because its public domain marks are often
 * set by people who do not own the photo. Search runs on the scene's keywords; the image is
 * downloaded through Openverse's own image proxy, so the worker never fetches arbitrary hosts.
 * Each image keeps its attribution as a courtesy. With no match, a plain background.
 */
export class OpenverseImageAdapter implements ImageAdapter {
  readonly provider = 'openverse';
  readonly model = 'openverse-search';
  private readonly base: string;
  private readonly fetchFn: typeof fetch;
  private readonly fallback = new MockImageAdapter();

  constructor(private readonly opts: OpenverseOptions = {}) {
    this.base = (opts.baseUrl ?? 'https://api.openverse.org/v1').replace(/\/$/, '');
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  async generate(input: ImageInput, signal?: AbortSignal): Promise<ImageResult> {
    const words = keywordsOf(input.prompt);
    // Fewer words each time: a long phrase often finds nothing.
    for (const n of [words.length, 2, 1]) {
      if (n < 1 || n > words.length) continue;
      const found = await this.search(words.slice(0, n).join(' '), input, signal);
      const image = found ? await this.download(found, signal) : null;
      if (image) return image;
    }
    const plain = await this.fallback.generate(input);
    return {
      ...plain,
      attribution: 'Plain background: no public domain photo matched this scene',
    };
  }

  private headers() {
    return { 'user-agent': this.opts.userAgent ?? 'UniversalVideoStudio/1.0 (image search)' };
  }

  private signal(signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 30_000);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }

  private async search(
    q: string,
    input: ImageInput,
    signal?: AbortSignal,
  ): Promise<OpenverseImage | null> {
    const url = new URL(`${this.base}/images/`);
    url.searchParams.set('q', q);
    url.searchParams.set('license', PUBLIC_DOMAIN_LICENSES.join(','));
    url.searchParams.set('excluded_source', 'flickr');
    url.searchParams.set('mature', 'false');
    url.searchParams.set('page_size', '10');
    if (input.height !== input.width)
      url.searchParams.set('aspect_ratio', input.height > input.width ? 'tall' : 'wide');
    let res: Response;
    try {
      res = await this.fetchFn(url, { headers: this.headers(), signal: this.signal(signal) });
    } catch {
      throw new MediaProviderError('The image search could not be reached', true);
    }
    if (res.status === 429)
      throw new MediaProviderError('The image search limit was reached; try again later', true);
    if (!res.ok)
      throw new MediaProviderError(
        `The image search returned an error (${String(res.status)})`,
        res.status >= 500,
      );
    const body = (await res.json()) as { results?: OpenverseImage[] };
    // The license is checked again here: never trust the filter alone.
    return (
      (body.results ?? []).find(
        (r) => typeof r.id === 'string' && r.attribution && isPublicDomain(r.license),
      ) ?? null
    );
  }

  private async download(hit: OpenverseImage, signal?: AbortSignal): Promise<ImageResult | null> {
    const url = `${this.base}/images/${encodeURIComponent(hit.id)}/thumb/?full_size=true`;
    let res: Response;
    try {
      res = await this.fetchFn(url, { headers: this.headers(), signal: this.signal(signal) });
    } catch {
      return null;
    }
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > (this.opts.maxBytes ?? 15_000_000)) return null;
    const mime = sniffMime(bytes);
    if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') return null;
    return {
      image: bytes,
      mimeType: mime,
      extension: mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length),
      width: hit.width ?? 0,
      height: hit.height ?? 0,
      attribution: hit.attribution ?? undefined,
      ...(hit.foreign_landing_url ? { sourceUrl: hit.foreign_landing_url } : {}),
    };
  }
}
