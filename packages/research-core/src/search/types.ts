export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
  publishedAt?: string | undefined;
}

/** Search/research provider adapter (PRD §20: providers are pluggable). */
export interface SearchAdapter {
  readonly provider: string;
  search(query: string, opts?: { limit?: number; language?: string }): Promise<SearchResult[]>;
}
