import type { SearchAdapter, SearchResult } from './types.js';

interface WikiResponse {
  query?: { search?: { title: string; snippet: string; timestamp?: string }[] };
}

/**
 * Wikipedia full-text search (no key). Results are real article URLs; their content is still
 * fetched and checked like any other source. The API host is fixed: no user-controlled URL.
 */
export class WikipediaSearchAdapter implements SearchAdapter {
  readonly provider = 'wikipedia';
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async search(
    query: string,
    opts: { limit?: number; language?: string } = {},
  ): Promise<SearchResult[]> {
    const lang = /^[a-z]{2,3}$/.test(opts.language ?? '') ? (opts.language ?? 'en') : 'en';
    const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
    url.search = new URLSearchParams({
      action: 'query',
      list: 'search',
      srsearch: query.slice(0, 300),
      srlimit: String(Math.min(opts.limit ?? 5, 10)),
      format: 'json',
      utf8: '1',
    }).toString();
    const res = await this.fetchImpl(url, {
      headers: { 'user-agent': 'UniversalVideoStudio-Research/1.0' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Wikipedia search failed (HTTP ${String(res.status)})`);
    const body = (await res.json()) as WikiResponse;
    return (body.query?.search ?? []).map((r) => ({
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(r.title.replace(/ /g, '_'))}`,
      title: r.title,
      snippet: r.snippet.replace(/<[^>]+>/g, ''),
      publishedAt: r.timestamp,
    }));
  }
}
