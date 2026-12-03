/** Search/research provider adapter (PRD §20: provider still to be chosen). */
export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
  publishedAt?: string;
}

export interface SearchAdapter {
  readonly provider: string;
  search(query: string, opts?: { limit?: number; freshnessDays?: number }): Promise<SearchResult[]>;
}
