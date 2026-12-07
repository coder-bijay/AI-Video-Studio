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
import type { SourceType } from '@avs/shared-types';
import type { FoundSource, SearchProvider, TextAIProvider } from './index';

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

/** What opening a page found: the address it ended on, its title and readable text. */
export interface OpenedPage {
  accessible: boolean;
  url: string;
  title?: string;
  text: string;
}

const REFERENCE_HOSTS = /(^|\.)(wikipedia\.org|britannica\.com|nationalgeographic\.com|worldbookonline\.com)$/;

/** A rough source type from the address; ranking only, never verification. */
export function sourceTypeFromHost(host: string): SourceType {
  const h = host.toLowerCase();
  if (/(^|\.)(gov|mil)(\.[a-z]{2})?$/.test(h) || /(^|\.)gov\.[a-z]{2}$/.test(h) || /(^|\.)(europa\.eu|who\.int|un\.org)$/.test(h))
    return 'OFFICIAL_DOCUMENTATION';
  if (/(^|\.)(edu|ac\.[a-z]{2}|edu\.[a-z]{2})$/.test(h) || /(^|\.)(si\.edu|nhm\.ac\.uk|amnh\.org)$/.test(h)) return 'INSTITUTION';
  if (REFERENCE_HOSTS.test(h)) return 'REFERENCE';
  return 'OTHER';
}

/**
 * The writing AI (ChatGPT or Gemini) names pages it thinks state the facts. A suggestion is only
 * a candidate: each page is opened, and only pages that load are returned, with their real text
 * as the excerpt. Evidence is then judged from that text, so a model's memory never verifies a
 * claim, and an address the model got wrong is dropped instead of being recorded as a source.
 */
export class AiSourceSearchProvider implements SearchProvider {
  readonly name = 'ai';
  constructor(
    private readonly ai: Pick<TextAIProvider, 'suggestSources'>,
    private readonly openPage: (url: string) => Promise<OpenedPage>,
  ) {}

  async search(query: string): Promise<FoundSource[]> {
    const q = query.trim();
    if (!q) return [];
    const found: FoundSource[] = [];
    for (const s of await this.ai.suggestSources(q)) {
      let page: OpenedPage;
      try {
        page = await this.openPage(s.url);
      } catch {
        continue;
      }
      if (!page.accessible || page.text.trim().length < 200) continue;
      const host = new URL(page.url).hostname.replace(/^www\./, '');
      found.push({
        url: page.url,
        title: (page.title || s.title || host).slice(0, 300),
        publisher: host,
        type: sourceTypeFromHost(host),
        excerpt: page.text,
        excerptComplete: true,
        retrieved: true,
      });
    }
    return found;
  }
}

/** Uses the second provider only when the first finds nothing (Wikipedia as the fallback). */
export class FallbackSearchProvider implements SearchProvider {
  readonly name: string;
  constructor(
    private readonly first: SearchProvider,
    private readonly second: SearchProvider,
  ) {
    this.name = `${first.name}+${second.name}`;
  }

  async search(query: string): Promise<FoundSource[]> {
    const r = await this.first.search(query);
    return r.length ? r : this.second.search(query);
  }
}

export interface SearchProviderEnv {
  SEARCH_PROVIDER?: string;
  WIKIPEDIA_LANG?: string;
  WIKIPEDIA_USER_AGENT?: string;
}

/**
 * Which search runs. SEARCH_PROVIDER=ai | wikipedia | none; unset = the writing AI when a real one
 * is configured (with Wikipedia as its fallback when WIKIPEDIA_USER_AGENT is set), else Wikipedia
 * when WIKIPEDIA_USER_AGENT is set, else none. Wikimedia requires an operator contact.
 */
export function searchProviderName(env: SearchProviderEnv, textProviderName: string): string {
  const kind = (env.SEARCH_PROVIDER || (textProviderName !== 'mock' ? 'ai' : env.WIKIPEDIA_USER_AGENT ? 'wikipedia' : 'none')).toLowerCase();
  if (!['ai', 'wikipedia', 'none'].includes(kind)) throw new Error(`Unknown SEARCH_PROVIDER "${env.SEARCH_PROVIDER}" (use ai, wikipedia or none)`);
  if (kind === 'ai' && textProviderName === 'mock') throw new Error('SEARCH_PROVIDER=ai needs OPENAI_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY');
  return kind === 'ai' && env.WIKIPEDIA_USER_AGENT ? 'ai+wikipedia' : kind;
}

export function createSearchProvider(env: SearchProviderEnv, deps: { ai: TextAIProvider; openPage: (url: string) => Promise<OpenedPage> }): SearchProvider {
  const name = searchProviderName(env, deps.ai.name);
  const wikipedia = () => new WikipediaSearchProvider({ lang: env.WIKIPEDIA_LANG || 'en', userAgent: env.WIKIPEDIA_USER_AGENT });
  if (name === 'none') return new NoSearchProvider();
  if (name === 'wikipedia') return wikipedia();
  const ai = new AiSourceSearchProvider(deps.ai, deps.openPage);
  return name === 'ai+wikipedia' ? new FallbackSearchProvider(ai, wikipedia()) : ai;
}
