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
import { configureProviderLimits, politely, providerLimits, TtlCache } from './limits';
import { providerBaseUrl } from './provider-url';

/** Licences that allow commercial use and modification. */
export const COMMERCIAL_SAFE_LICENSES = ['cc0', 'pdm', 'by', 'by-sa'] as const;
export type StockLicense = (typeof COMMERCIAL_SAFE_LICENSES)[number];
const LICENSE_SET: ReadonlySet<string> = new Set(COMMERCIAL_SAFE_LICENSES);
/**
 * No copyright left to respect: CC0 (waived) and the Public Domain Mark. Auto mode and the
 * "public domain only" filter use just these, so nothing needs a credit and nothing can be claimed.
 */
export const PUBLIC_DOMAIN_LICENSES = ['cc0', 'pdm'] as const satisfies readonly StockLicense[];
/**
 * Sources where anyone uploading picks the licence themselves (so a wrong label is common).
 * Public-domain-only searches leave them out and use museums, Wikimedia Commons, iNaturalist,
 * StockSnap, rawpixel's public domain set and similar curated collections.
 */
export const SELF_LABELLED_SOURCES = ['flickr'] as const;
const SELF_LABELLED: ReadonlySet<string> = new Set(SELF_LABELLED_SOURCES);

/** True when a work is public domain from a curated source: safe to use with no credit and no claim. */
export function isPublicDomainWork(img: Pick<StockImage, 'license' | 'source'>): boolean {
  return (PUBLIC_DOMAIN_LICENSES as readonly string[]).includes(img.license) && !SELF_LABELLED.has((img.source ?? '').toLowerCase());
}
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

export interface StockSearchOptions {
  page?: number;
  pageSize?: number;
  orientation?: 'tall' | 'wide' | 'square';
  /** Only public domain works from curated sources (see isPublicDomainWork). */
  publicDomainOnly?: boolean;
}

export interface StockImageProvider {
  readonly name: string;
  search(query: string, opts?: StockSearchOptions): Promise<StockSearchResult>;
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
  /** Waits-and-retries on a busy (429/503) answer before giving up; default 2. */
  busyRetries?: number;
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

  async search(query: string, opts: StockSearchOptions = {}): Promise<StockSearchResult> {
    const q = query.trim().slice(0, 200);
    if (!q) return { results: [], page: 1, pageCount: 0, total: 0 };
    const params = new URLSearchParams({
      q,
      license: (opts.publicDomainOnly ? PUBLIC_DOMAIN_LICENSES : COMMERCIAL_SAFE_LICENSES).join(','),
      mature: 'false',
      page: String(Math.min(Math.max(opts.page ?? 1, 1), 20)),
      // Anonymous clients may request at most 20 per page.
      page_size: String(Math.min(Math.max(opts.pageSize ?? 20, 1), 20)),
    });
    if (opts.orientation) params.set('aspect_ratio', opts.orientation);
    if (opts.publicDomainOnly) params.set('excluded_source', SELF_LABELLED_SOURCES.join(','));
    const body = await this.request(`/v1/images/?${params}`);
    const parsed = SearchSchema.safeParse(body);
    if (!parsed.success) throw new Error('Openverse returned an unexpected shape');
    return {
      results: parsed.data.results
        .map(toStockImage)
        // Checked again here: the filter is the library's, the guarantee is ours.
        .filter((x): x is StockImage => x !== null && (!opts.publicDomainOnly || isPublicDomainWork(x))),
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

  /** Same search or lookup within a few hours: answered from memory (many scenes and videos ask alike). */
  private readonly cache = new TtlCache<unknown>(6 * 3600_000, 1000);

  private async request(path: string, notFoundIsNull = false): Promise<unknown> {
    const key = `${notFoundIsNull}:${path}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const body = await this.fetchJson(path, notFoundIsNull);
    this.cache.set(key, body);
    return body;
  }

  private async fetchJson(path: string, notFoundIsNull: boolean): Promise<unknown> {
    const doFetch = this.opts.fetch ?? (fetch as unknown as FetchLike);
    const res = await providerLimits.stock.run(() =>
      politely(
        () =>
          doFetch(`${this.base}${path}`, {
            headers: { 'user-agent': this.opts.userAgent || DEFAULT_OPENVERSE_USER_AGENT, accept: 'application/json' },
            signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
          }),
        { retries: this.opts.busyRetries ?? 2, maxWaitMs: 15_000 },
      ),
    );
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
export function createStockImageProvider(env: {
  STOCK_IMAGE_PROVIDER?: string;
  OPENVERSE_USER_AGENT?: string;
  OPENVERSE_BASE_URL?: string;
  STOCK_MAX_CONCURRENT?: number;
}): StockImageProvider | null {
  configureProviderLimits({ stock: env.STOCK_MAX_CONCURRENT });
  const kind = (env.STOCK_IMAGE_PROVIDER || 'openverse').toLowerCase();
  if (kind === 'none') return null;
  if (kind === 'openverse')
    return new OpenverseProvider({
      userAgent: env.OPENVERSE_USER_AGENT,
      baseUrl: providerBaseUrl(env.OPENVERSE_BASE_URL, 'https://api.openverse.org', 'OPENVERSE_BASE_URL'),
    });
  throw new Error(`Unknown STOCK_IMAGE_PROVIDER "${env.STOCK_IMAGE_PROVIDER}" (use openverse or none)`);
}

const FILLER = new Set(
  'a an the and or of in on at by to for with from into onto over under near across around through its it this that these those is are was were be being very some each who which while as up down out off cute little small big tiny gentle gently softly peacefully calm cozy beautiful bright glowing soft warm close closeup shot view scene showing image photo picture illustration style cinematic realistic animated cartoon edge surrounded sitting standing swimming resting walking running looking playing holding lying flying playful cheerful joyful happy fun funny lively whimsical magical dreamy adorable lovely pretty vivid vibrant colorful colourful colors colours pastel sparkling shining shiny bubbly warmly brightly friendly kid-friendly winding pouring floating flowing'.split(
    ' ',
  ),
);

/** The meaningful words of a scene description, in order, without repeats. */
export function keywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !FILLER.has(w));
  return [...new Set(words)];
}

/**
 * Photo libraries match keywords, not sentences ("a cute turtle sitting by a pond at night" finds
 * nothing; "turtle pond night" finds hundreds). Gives the main words, then fewer, most specific first.
 */
export function stockQueries(text: string): string[] {
  const k = keywords(text);
  return [...new Set([k.slice(0, 4), k.slice(0, 2), k.slice(0, 1)].map((w) => w.join(' ')).filter(Boolean))];
}

/** True when the photo shares a word with the video's topic (a one-word match must be on topic). */
const onTopic = (img: Pick<StockImage, 'title' | 'tags'>, topic: string) => {
  const t = stems(topic);
  return [...stems(`${img.title} ${img.tags.join(' ')}`)].some((w) => t.has(w));
};

/** A word's simple base form, so "trees" matches "tree" and "snowy" matches "snow". */
function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 3 && w.endsWith('es') && /(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  if (w.length > 4 && w.endsWith('y')) return w.slice(0, -1);
  return w;
}
const stems = (text: string) => new Set(keywords(text).map(stem));

/**
 * Pictures of people. Even in a public domain photo, a recognisable person keeps rights over their
 * likeness, so such photos are only used when the scene is about people.
 */
const PEOPLE = new Set(
  'person people man men woman women boy boys girl girls child children kid kids portrait selfie face faces politician actor actress celebrity crowd family baby'
    .split(' ')
    .map(stem),
);
const showsPeople = (words: ReadonlySet<string>) => [...words].some((w) => PEOPLE.has(w));

/** How well a photo fits a scene: shared words (0 = unrelated); -1 when it must not be used. */
export function stockScore(img: Pick<StockImage, 'title' | 'tags'>, sceneText: string): number {
  const want = stems(sceneText);
  const have = stems(`${img.title} ${img.tags.join(' ')}`);
  if (showsPeople(have) && !showsPeople(want)) return -1;
  return [...want].filter((w) => have.has(w)).length;
}

/**
 * Picks the result that fits the scene best (most shared words, then the library's own order).
 * Skips works already used, unrelated ones and pictures of people the scene isn't about.
 */
export function pickStock(results: readonly StockImage[], sceneText: string, exclude: ReadonlySet<string> = new Set()): StockImage | null {
  return bestOf(results, sceneText, exclude)?.img ?? null;
}

function bestOf(results: readonly StockImage[], sceneText: string, exclude: ReadonlySet<string>) {
  let best: { img: StockImage; score: number } | null = null;
  for (const img of results) {
    if (exclude.has(img.id)) continue;
    const score = stockScore(img, sceneText);
    if (score >= 1 && (!best || score > best.score)) best = { img, score };
  }
  return best;
}

/**
 * The best public domain photo for a scene: keyword searches from the scene text, then the topic,
 * tall photos first (the video is vertical). A photo sharing two or more words with the scene is
 * taken at once; otherwise the best partial match; null (animated background) when nothing fits.
 */
export async function findPublicDomainPhoto(
  provider: StockImageProvider,
  sceneText: string,
  topic: string,
  exclude: ReadonlySet<string> = new Set(),
): Promise<StockImage | null> {
  const fit = `${sceneText} ${topic}`;
  const strong = Math.min(2, stems(fit).size);
  let best: { img: StockImage; score: number } | null = null;
  for (const q of [...new Set([...stockQueries(sceneText), ...stockQueries(topic)])]) {
    for (const orientation of ['tall', undefined] as const) {
      const r = await provider.search(q, { pageSize: 20, publicDomainOnly: true, ...(orientation && { orientation }) });
      const found = bestOf(r.results, fit, exclude);
      // Equal matches: the one on the video's topic wins.
      const better = found && (!best || found.score > best.score || (found.score === best.score && !onTopic(best.img, topic) && onTopic(found.img, topic)));
      if (found && better) best = found;
      if (best && best.score >= strong) return best.img;
    }
  }
  // A photo sharing just one word is used only when that word is the topic's ("ocean" for a video
  // about the ocean), never a passing word of the description: a puppy is not a river.
  return best && (best.score >= strong || onTopic(best.img, topic)) ? best.img : null;
}

/**
 * Several public domain photos that match a scene, best first, for the scene editor to offer.
 * Unrelated photos and pictures of people the scene isn't about are never included.
 */
export async function suggestPublicDomainPhotos(
  provider: StockImageProvider,
  sceneText: string,
  topic: string,
  opts: { limit?: number; exclude?: ReadonlySet<string>; maxSearches?: number } = {},
): Promise<{ image: StockImage; score: number }[]> {
  const limit = opts.limit ?? 6;
  const exclude = opts.exclude ?? new Set<string>();
  const fit = `${sceneText} ${topic}`;
  const found = new Map<string, { image: StockImage; score: number }>();
  let searches = 0;
  for (const q of [...new Set([...stockQueries(sceneText), ...stockQueries(topic)])]) {
    if (searches++ >= (opts.maxSearches ?? 4)) break;
    const r = await provider.search(q, { pageSize: 20, publicDomainOnly: true, orientation: 'tall' });
    for (const image of r.results) {
      if (exclude.has(image.id) || found.has(image.id)) continue;
      const score = stockScore(image, fit);
      if (score >= 1) found.set(image.id, { image, score });
    }
    if (found.size >= limit * 2) break;
  }
  const ranked = [...found.values()].sort((a, b) => b.score - a.score);
  // Enough photos sharing two or more words with the scene? Then one-word look-alikes
  // ("Sleepy Hollow" for a sleepy owl) are left out.
  const strong = ranked.filter((x) => x.score >= 2);
  return (strong.length >= 2 ? strong : ranked).slice(0, limit);
}

/** Ranks the owner's own media for a scene by its tags; only matching items, best first. */
export function rankLibrary<T extends { id: string; tags: string[] }>(assets: readonly T[], sceneText: string): { asset: T; score: number }[] {
  // One shared everyday word ("sleepy", "forest") is not a match when the scene says more than
  // that: a yawning fox is not an owl. Short scenes ("A fox") still match on one word.
  const need = keywords(sceneText).length >= 4 ? 2 : 1;
  return assets
    .map((asset) => ({ asset, score: stockScore({ title: '', tags: asset.tags.filter((t) => t !== 'stock' && t !== 'upload' && t !== 'scene') }, sceneText) }))
    .filter((x) => x.score >= need)
    .sort((a, b) => b.score - a.score);
}
