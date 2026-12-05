/**
 * Phase 8 — free stock images from Openverse (openly licensed media, no API key).
 *
 * A stock search, not image generation: results are real works by real creators, so every
 * import keeps the creator, licence and a link back (provenance), and only licences that allow
 * commercial use and adaptation are offered (CC0, Public Domain Mark, CC BY, CC BY-SA).
 * Non-commercial (NC) and no-derivatives (ND) works never appear: a monetised, captioned,
 * cropped video would break those terms. CC BY/BY-SA require attribution, which the app adds
 * to the publish description (see videoCredits).
 *
 * The image URL is never taken from the browser: imports look the work up again by id here and
 * use the URL Openverse returns, then download it through the SSRF-safe fetch.
 */
import { z } from 'zod';
import { providerBaseUrl } from './provider-url';

/** Licences that allow commercial use and modification. */
export const COMMERCIAL_SAFE_LICENSES = ['cc0', 'pdm', 'by', 'by-sa'] as const;
export type StockLicense = (typeof COMMERCIAL_SAFE_LICENSES)[number];
const LICENSE_SET: ReadonlySet<string> = new Set(COMMERCIAL_SAFE_LICENSES);
/** Attribution is required for these. */
export const ATTRIBUTION_REQUIRED: ReadonlySet<StockLicense> = new Set(['by', 'by-sa']);

export const DEFAULT_OPENVERSE_USER_AGENT = 'AI-Video-Studio/0.1 (self-hosted video tool)';
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const webUrl = z
  .string()
  .url()
  .refine((u) => u.startsWith('https://') || u.startsWith('http://'), 'http(s) only');

const ResultSchema = z.object({
  id: z.string().regex(ID_RE),
  title: z.string().nullish(),
  foreign_landing_url: webUrl.nullish(),
  url: webUrl,
  creator: z.string().nullish(),
  creator_url: webUrl.nullish(),
  license: z.string(),
  license_version: z.string().nullish(),
  license_url: webUrl.nullish(),
  provider: z.string().nullish(),
  source: z.string().nullish(),
  attribution: z.string().nullish(),
  mature: z.boolean().nullish(),
  width: z.number().nullish(),
  height: z.number().nullish(),
  thumbnail: webUrl.nullish(),
  tags: z.array(z.object({ name: z.string() })).nullish(),
});
const SearchSchema = z.object({ result_count: z.number(), page_count: z.number(), page: z.number(), results: z.array(z.unknown()) });

export interface StockImage {
  id: string;
  provider: 'openverse';
  title: string;
  /** Full-size image (fetched only by the worker, through the SSRF-safe fetch). */
  url: string;
  thumbnailUrl: string | null;
  landingUrl: string | null;
  creator: string | null;
  creatorUrl: string | null;
  license: StockLicense;
  licenseVersion: string | null;
  licenseUrl: string | null;
  /** Human-readable credit line, e.g. "“Title” by Creator, CC BY 2.0". */
  attribution: string;
  attributionRequired: boolean;
  source: string | null;
  width: number | null;
  height: number | null;
  tags: string[];
}

export interface StockSearchResult {
  results: StockImage[];
  page: number;
  pageCount: number;
  total: number;
}

export interface StockImageProvider {
  readonly name: string;
  search(query: string, opts?: { page?: number; pageSize?: number; orientation?: 'tall' | 'wide' | 'square' }): Promise<StockSearchResult>;
  /** Looks one work up by id; null when it no longer exists or its licence is not allowed. */
  get(id: string): Promise<StockImage | null>;
}

/** Openverse refused for rate reasons (anonymous clients get a small per-minute/day budget). */
export class StockRateLimitedError extends Error {
  constructor(readonly retryAfterSec: number | null) {
    super(`Openverse is rate-limiting this server${retryAfterSec ? `; try again in ${retryAfterSec}s` : ''}.`);
  }
}

type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; headers?: { get(name: string): string | null }; json(): Promise<unknown> }>;

export interface OpenverseOptions {
  userAgent?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: FetchLike;
}

export function licenseLabel(license: StockLicense, version: string | null) {
  if (license === 'cc0') return 'CC0 1.0';
  if (license === 'pdm') return 'Public Domain Mark';
  return `CC ${license.toUpperCase()}${version ? ` ${version}` : ''}`;
}

export function creditLine(img: Pick<StockImage, 'title' | 'creator' | 'license' | 'licenseVersion' | 'licenseUrl' | 'landingUrl'>) {
  const work = img.title ? `“${img.title}”` : 'Image';
  const by = img.creator ? ` by ${img.creator}` : '';
  const lic = licenseLabel(img.license, img.licenseVersion);
  const links = [img.landingUrl, img.licenseUrl].filter(Boolean).join(' · ');
  return `${work}${by}, ${lic}${links ? ` (${links})` : ''}`;
}

/** Maps one API result; null if it is unusable (bad shape, mature, or a licence we don't allow). */
export function toStockImage(raw: unknown): StockImage | null {
  const p = ResultSchema.safeParse(raw);
  if (!p.success) return null;
  const r = p.data;
  const license = r.license.toLowerCase();
  if (!LICENSE_SET.has(license) || r.mature) return null;
  const lic = license as StockLicense;
  const img: StockImage = {
    id: r.id,
    provider: 'openverse',
    title: (r.title ?? '').trim().slice(0, 300) || 'Untitled',
    url: r.url,
    thumbnailUrl: r.thumbnail ?? null,
    landingUrl: r.foreign_landing_url ?? null,
    creator: r.creator?.trim().slice(0, 200) || null,
    creatorUrl: r.creator_url ?? null,
    license: lic,
    licenseVersion: r.license_version ?? null,
    licenseUrl: r.license_url ?? null,
    attribution: '',
    attributionRequired: ATTRIBUTION_REQUIRED.has(lic),
    source: r.source ?? r.provider ?? null,
    width: r.width ?? null,
    height: r.height ?? null,
    tags: (r.tags ?? []).map((t) => t.name.slice(0, 50)).slice(0, 20),
  };
  img.attribution = creditLine(img);
  return img;
}

export class OpenverseProvider implements StockImageProvider {
  readonly name = 'openverse';
  private readonly base: string;
  constructor(private readonly opts: OpenverseOptions = {}) {
    this.base = (opts.baseUrl ?? 'https://api.openverse.org').replace(/\/$/, '');
  }

  async search(query: string, opts: { page?: number; pageSize?: number; orientation?: 'tall' | 'wide' | 'square' } = {}): Promise<StockSearchResult> {
    const q = query.trim().slice(0, 200);
    if (!q) return { results: [], page: 1, pageCount: 0, total: 0 };
    const params = new URLSearchParams({
      q,
      license: COMMERCIAL_SAFE_LICENSES.join(','),
      mature: 'false',
      page: String(Math.min(Math.max(opts.page ?? 1, 1), 20)),
      // Anonymous clients may request at most 20 per page.
      page_size: String(Math.min(Math.max(opts.pageSize ?? 20, 1), 20)),
    });
    if (opts.orientation) params.set('aspect_ratio', opts.orientation);
    const body = await this.request(`/v1/images/?${params}`);
    const parsed = SearchSchema.safeParse(body);
    if (!parsed.success) throw new Error('Openverse returned an unexpected shape');
    return {
      results: parsed.data.results.map(toStockImage).filter((x): x is StockImage => x !== null),
      page: parsed.data.page,
      pageCount: parsed.data.page_count,
      total: parsed.data.result_count,
    };
  }

  async get(id: string): Promise<StockImage | null> {
    if (!ID_RE.test(id)) return null;
    const body = await this.request(`/v1/images/${id}/`, true);
    return body === null ? null : toStockImage(body);
  }

  private async request(path: string, notFoundIsNull = false): Promise<unknown> {
    const doFetch = this.opts.fetch ?? (fetch as unknown as FetchLike);
    const res = await doFetch(`${this.base}${path}`, {
      headers: { 'user-agent': this.opts.userAgent || DEFAULT_OPENVERSE_USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    if (res.status === 429) {
      const ra = Number(res.headers?.get('retry-after'));
      throw new StockRateLimitedError(Number.isFinite(ra) && ra > 0 ? ra : null);
    }
    if (notFoundIsNull && res.status === 404) return null;
    if (!res.ok) throw new Error(`Openverse request failed with status ${res.status}`);
    return res.json();
  }
}

/** STOCK_IMAGE_PROVIDER=openverse (default) | none. */
export function createStockImageProvider(env: { STOCK_IMAGE_PROVIDER?: string; OPENVERSE_USER_AGENT?: string; OPENVERSE_BASE_URL?: string }): StockImageProvider | null {
  const kind = (env.STOCK_IMAGE_PROVIDER || 'openverse').toLowerCase();
  if (kind === 'none') return null;
  if (kind === 'openverse')
    return new OpenverseProvider({
      userAgent: env.OPENVERSE_USER_AGENT,
      baseUrl: providerBaseUrl(env.OPENVERSE_BASE_URL, 'https://api.openverse.org', 'OPENVERSE_BASE_URL'),
    });
  throw new Error(`Unknown STOCK_IMAGE_PROVIDER "${env.STOCK_IMAGE_PROVIDER}" (use openverse or none)`);
}
