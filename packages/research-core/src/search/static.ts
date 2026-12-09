import type { SearchAdapter, SearchResult } from './types.js';

/** Fixed results keyed by query substring (tests and offline development). */
export class StaticSearchAdapter implements SearchAdapter {
  readonly provider = 'static';
  readonly queries: string[] = [];
  constructor(private readonly results: Record<string, SearchResult[]>) {}

  search(query: string, opts: { limit?: number } = {}): Promise<SearchResult[]> {
    this.queries.push(query);
    const key = Object.keys(this.results).find((k) =>
      query.toLowerCase().includes(k.toLowerCase()),
    );
    return Promise.resolve((key ? (this.results[key] ?? []) : []).slice(0, opts.limit ?? 10));
  }
}
