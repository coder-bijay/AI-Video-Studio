/**
 * Phase 5 — Wikipedia search (free, no key) behind SearchProvider.
 *
 * Uses the MediaWiki Action API (generator=search) and returns only what the API returns:
 * nothing is invented, and an empty or failed search is reported as such (spec §5.3).
 *
 * - Each result cites a revision permalink (index.php?title=…&oldid=…), so evidence stays
 *   pinned to the exact text that was judged even after the article is edited.
 * - Type REFERENCE, publisher "Wikipedia": one publisher, so Wikipedia alone never meets an
 *   "independent publishers ≥ 2" threshold — medium/high-risk claims still need other sources.
 * - publishedAt is the revision timestamp (when the cited text was last changed).
 * - Disambiguation pages are skipped; they make no claims.
 * - Wikimedia throttles anonymous API clients whose User-Agent has no contact, so the operator
 *   sets WIKIPEDIA_USER_AGENT (app name + contact URL or email). Without it the factory leaves
 *   search off rather than make requests that get rate-limited. Requests are spaced out, and a
 *   429 is reported with its Retry-After instead of being retried in a tight loop.
 */
import { z } from 'zod';
import type { FoundSource, SearchProvider } from './index';

export const DEFAULT_WIKIPEDIA_USER_AGENT = 'AI-Video-Studio/0.1 (self-hosted research tool; https://www.mediawiki.org/wiki/API:Etiquette)';
const LANG_RE = /^[a-z]{2,3}(-[a-z]+)?$/;

const PageSchema = z.object({
  pageid: z.number(),
  title: z.string(),
  index: z.number().optional(),
  canonicalurl: z.string().url().optional(),
  fullurl: z.string().url(),
  lastrevid: z.number().optional(),
  extract: z.string().optional(),
  revisions: z.array(z.object({ timestamp: z.string() })).optional(),
  pageprops: z.record(z.string(), z.unknown()).optional(),
});
const ResponseSchema = z.object({
  query: z.object({ pages: z.array(PageSchema) }).optional(),
  error: z.object({ code: z.string(), info: z.string().optional() }).optional(),
});

type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; headers?: { get(name: string): string | null }; json(): Promise<unknown> }>;

/** Wikimedia refused the request for rate reasons; the job's retry/backoff handles it. */
export class SearchRateLimitedError extends Error {
  constructor(
    readonly provider: string,
    readonly retryAfterSec: number | null,
  ) {
    super(
      `${provider} is rate-limiting this server (429)${retryAfterSec ? `; retry after ${retryAfterSec}s` : ''}. ` +
        'Set WIKIPEDIA_USER_AGENT to an app name with a contact URL or email, and keep request volume low.',
    );
  }
}

export interface WikipediaOptions {
  /** Wikipedia language edition, e.g. en or ne. */
  lang?: string;
  userAgent?: string;
  limit?: number;
  timeoutMs?: number;
  /** Minimum gap between requests from this process (Wikimedia asks for serial, modest traffic). */
  minIntervalMs?: number;
  fetch?: FetchLike;
}

export class WikipediaSearchProvider implements SearchProvider {
  readonly name = 'wikipedia';
  private readonly lang: string;
  private readonly host: string;
  private nextSlot = 0;

  constructor(private readonly opts: WikipediaOptions = {}) {
    this.lang = (opts.lang ?? 'en').toLowerCase();
    if (!LANG_RE.test(this.lang)) throw new Error(`Invalid Wikipedia language "${opts.lang}"`);
    this.host = `${this.lang}.wikipedia.org`;
  }

  async search(query: string): Promise<FoundSource[]> {
    const q = query.trim().slice(0, 300);
    if (!q) return [];
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      generator: 'search',
      gsrsearch: q,
      gsrlimit: String(Math.min(Math.max(this.opts.limit ?? 5, 1), 10)),
      gsrnamespace: '0',
      prop: 'extracts|info|revisions|pageprops',
      exintro: '1',
      explaintext: '1',
      exsentences: '6',
      exlimit: 'max',
      inprop: 'url',
      rvprop: 'timestamp',
      ppprop: 'disambiguation',
    });
    const doFetch = this.opts.fetch ?? (fetch as unknown as FetchLike);
    await this.throttle();
    const res = await doFetch(`https://${this.host}/w/api.php?${params}`, {
      headers: { 'user-agent': this.opts.userAgent || DEFAULT_WIKIPEDIA_USER_AGENT, accept: 'application/json' },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 10_000),
    });
    if (res.status === 429) {
      const ra = Number(res.headers?.get('retry-after'));
      throw new SearchRateLimitedError('Wikipedia', Number.isFinite(ra) && ra > 0 ? ra : null);
    }
    if (!res.ok) throw new Error(`Wikipedia search failed with status ${res.status}`);
    const parsed = ResponseSchema.safeParse(await res.json());
    if (!parsed.success) throw new Error('Wikipedia search returned an unexpected shape');
    if (parsed.data.error) throw new Error(`Wikipedia search error: ${parsed.data.error.code}`);

    return (parsed.data.query?.pages ?? [])
      .filter((p) => !p.pageprops || !('disambiguation' in p.pageprops))
      .filter((p) => (p.extract ?? '').trim().length > 0)
      .filter((p) => this.onWiki(p.canonicalurl ?? p.fullurl))
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((p) => ({
        url: this.permalink(p.title, p.lastrevid, p.canonicalurl ?? p.fullurl),
        title: p.title,
        publisher: 'Wikipedia',
        publishedAt: p.revisions?.[0]?.timestamp,
        type: 'REFERENCE' as const,
        excerpt: p.extract!.trim().slice(0, 2000),
        excerptComplete: true,
      }));
  }

  /** Serializes requests at least minIntervalMs apart (default 1 s). */
  private async throttle() {
    const gap = this.opts.minIntervalMs ?? 1000;
    const now = Date.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  /** Only cite pages on the edition that was searched. */
  private onWiki(url: string) {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && u.hostname === this.host;
    } catch {
      return false;
    }
  }

  private permalink(title: string, revId: number | undefined, fallback: string) {
    if (!revId) return fallback;
    return `https://${this.host}/w/index.php?${new URLSearchParams({ title: title.replace(/ /g, '_'), oldid: String(revId) })}`;
  }
}

export class NoSearchProvider implements SearchProvider {
  readonly name = 'none';
  /** Returns nothing: never fabricates sources (spec §5.3). Claims then need evidence added by hand. */
  async search(): Promise<FoundSource[]> {
    return [];
  }
}

/**
 * SEARCH_PROVIDER=wikipedia | none. Unset: Wikipedia when WIKIPEDIA_USER_AGENT is configured
 * (an operator contact, which Wikimedia requires to avoid throttling), otherwise none.
 */
export function createSearchProvider(env: { SEARCH_PROVIDER?: string; WIKIPEDIA_LANG?: string; WIKIPEDIA_USER_AGENT?: string }): SearchProvider {
  const kind = (env.SEARCH_PROVIDER || (env.WIKIPEDIA_USER_AGENT ? 'wikipedia' : 'none')).toLowerCase();
  if (kind === 'none') return new NoSearchProvider();
  if (kind === 'wikipedia') return new WikipediaSearchProvider({ lang: env.WIKIPEDIA_LANG || 'en', userAgent: env.WIKIPEDIA_USER_AGENT });
  throw new Error(`Unknown SEARCH_PROVIDER "${env.SEARCH_PROVIDER}" (use wikipedia or none)`);
}
