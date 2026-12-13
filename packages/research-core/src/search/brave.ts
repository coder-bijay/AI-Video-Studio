import type { SearchAdapter, SearchResult } from './types.js';

interface BraveResponse {
  web?: {
    results?: {
      url: string;
      title: string;
      description?: string;
      page_age?: string;
      age?: string;
    }[];
  };
}

const stripTags = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

/**
 * Brave Search web results (BRAVE_SEARCH_API_KEY; the free plan allows a few thousand queries a
 * month). It finds news, reviews and manufacturer pages that Wikipedia does not hold, such as the
 * local price of a product launched this year. Results are only candidates: every page is still
 * fetched and checked like any other source. The API host is fixed: no user-controlled URL.
 */
export class BraveSearchAdapter implements SearchAdapter {
  readonly provider = 'brave';
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!apiKey) throw new Error('Brave Search API key is not configured');
  }

  async search(
    query: string,
    opts: { limit?: number; language?: string } = {},
  ): Promise<SearchResult[]> {
    const url = new URL('https://api.search.brave.com/res/v1/web/search');
    const params: Record<string, string> = {
      q: query.slice(0, 380),
      count: String(Math.min(Math.max(opts.limit ?? 5, 1), 20)),
      safesearch: 'moderate',
    };
    if (/^[a-z]{2}$/.test(opts.language ?? '')) params.search_lang = opts.language ?? 'en';
    url.search = new URLSearchParams(params).toString();
    const res = await this.fetchImpl(url, {
      headers: { accept: 'application/json', 'x-subscription-token': this.apiKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Brave search failed (HTTP ${String(res.status)})`);
    const body = (await res.json()) as BraveResponse;
    return (body.web?.results ?? [])
      .filter((r) => /^https?:\/\//.test(r.url))
      .map((r) => ({
        url: r.url,
        title: stripTags(r.title),
        snippet: stripTags(r.description ?? ''),
        publishedAt: r.page_age,
      }));
  }
}

/**
 * Asks several search providers and merges their results, best provider first, without repeats.
 * One provider failing (quota, outage) does not fail the search while another still answers.
 */
export class CombinedSearchAdapter implements SearchAdapter {
  readonly provider: string;
  constructor(private readonly adapters: readonly SearchAdapter[]) {
    if (!adapters.length) throw new Error('No search provider is configured');
    this.provider = adapters.map((a) => a.provider).join('+');
  }

  async search(
    query: string,
    opts: { limit?: number; language?: string } = {},
  ): Promise<SearchResult[]> {
    const settled = await Promise.allSettled(this.adapters.map((a) => a.search(query, opts)));
    const ok = settled.filter(
      (s): s is PromiseFulfilledResult<SearchResult[]> => s.status === 'fulfilled',
    );
    if (!ok.length) {
      const first = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
      throw first?.reason instanceof Error
        ? first.reason
        : new Error('Every search provider failed');
    }
    const seen = new Set<string>();
    const merged: SearchResult[] = [];
    for (const r of ok.flatMap((s) => s.value)) {
      const key = r.url.replace(/[#?].*$/, '').replace(/\/$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
    }
    return merged.slice(0, (opts.limit ?? 5) * this.adapters.length);
  }
}
