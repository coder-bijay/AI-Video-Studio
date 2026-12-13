import { createHash } from 'node:crypto';
import { evidenceExcerpts, extractMetadata, htmlToText, specExcerpts } from './extract.js';
import { FetchFailedError, type FetchedPage } from './net/safe-fetch.js';
import { normalizeUrl, siteOf, UnsafeUrlError, urlFingerprint } from './net/url.js';
import type { ResearchPlan } from './plan.js';
import type { SearchAdapter, SearchResult } from './search/types.js';

export type SourceStatus = 'OK' | 'STALE' | 'INACCESSIBLE' | 'BLOCKED' | 'NO_EVIDENCE';

export interface CollectedSource {
  url: string;
  finalUrl: string | null;
  normalizedUrl: string;
  fingerprint: string;
  site: string;
  title: string;
  publisher: string | null;
  author: string | null;
  publishedAt: string | null;
  modifiedAt: string | null;
  retrievedAt: string;
  contentHash: string | null;
  httpStatus: number | null;
  status: SourceStatus;
  statusReason: string | null;
  excerpts: string[];
  query: string;
  provider: string;
  preferred: boolean;
  /** Normalised URLs of results merged into this one. */
  duplicates: string[];
}

export interface ResearchOutcome {
  sources: CollectedSource[];
  usable: number;
  independentSites: number;
  meetsPlan: boolean;
  gaps: string[];
}

export interface PipelineDeps {
  search: SearchAdapter;
  fetchPage: (url: string) => Promise<FetchedPage>;
  now?: () => Date;
  language?: string;
  onProgress?: (pct: number) => void | Promise<void>;
}

/** The query recorded for a source the user linked to, instead of one found by search. */
export const USER_LINK = 'your link';

const domainMatches = (site: string, list: string[]) =>
  list.some((d) => site === d || site.endsWith(`.${d}`));

/**
 * Search → de-duplicate → fetch → extract → classify (P05-BE-02/04/05). Every source keeps its
 * provenance. Failures are recorded, not hidden, and nothing is ever synthesised: a source
 * that could not be read has no excerpts.
 */
export async function runResearch(
  plan: ResearchPlan,
  deps: PipelineDeps,
): Promise<ResearchOutcome> {
  const now = deps.now ?? (() => new Date());
  const candidates = new Map<string, { r: SearchResult; query: string; duplicates: string[] }>();
  // The user's own links come first. Same fetch, extraction and checks as any search result.
  for (const url of plan.sourceUrls ?? []) {
    try {
      const key = normalizeUrl(url);
      if (!candidates.has(key))
        candidates.set(key, {
          r: { url, title: '', snippet: '' },
          query: USER_LINK,
          duplicates: [],
        });
    } catch {
      continue;
    }
  }
  for (const query of plan.queries) {
    let results: SearchResult[];
    try {
      results = await deps.search.search(query, {
        limit: 8,
        ...(deps.language ? { language: deps.language } : {}),
      });
    } catch {
      continue; // one failed query should not sink the report; gaps are reported below
    }
    for (const r of results) {
      let key: string;
      try {
        key = normalizeUrl(r.url);
      } catch {
        continue;
      }
      const existing = candidates.get(key);
      if (existing) existing.duplicates.push(r.url);
      else candidates.set(key, { r, query, duplicates: [] });
    }
  }
  await deps.onProgress?.(20);

  // The user's links, then preferred domains, then search order; excluded domains are recorded
  // but not fetched. The user's links never use up the search results' fetch budget.
  const rank = (c: { r: SearchResult; query: string }) =>
    (c.query === USER_LINK ? 2 : 0) + Number(domainMatches(siteOf(c.r.url), plan.preferredDomains));
  const ordered = [...candidates.values()].sort((a, b) => rank(b) - rank(a));
  const sources: CollectedSource[] = [];
  const seenContent = new Map<string, CollectedSource>();
  const linked = ordered.filter((c) => c.query === USER_LINK).length;
  const toFetch = ordered.slice(0, plan.maxSourcesToFetch + linked);

  for (const [i, { r, query, duplicates }] of toFetch.entries()) {
    const site = siteOf(r.url);
    const base: CollectedSource = {
      url: r.url,
      finalUrl: null,
      normalizedUrl: normalizeUrl(r.url),
      fingerprint: urlFingerprint(r.url),
      site,
      title: r.title,
      publisher: null,
      author: null,
      publishedAt: r.publishedAt ?? null,
      modifiedAt: null,
      retrievedAt: now().toISOString(),
      contentHash: null,
      httpStatus: null,
      status: 'OK',
      statusReason: null,
      excerpts: [],
      query,
      provider: query === USER_LINK ? 'user-link' : deps.search.provider,
      preferred: domainMatches(site, plan.preferredDomains),
      duplicates: duplicates.map(normalizeUrl),
    };
    if (domainMatches(site, plan.excludedDomains)) {
      sources.push({
        ...base,
        status: 'BLOCKED',
        statusReason: 'User-generated platform; not used as evidence',
      });
      continue;
    }
    try {
      const page = await deps.fetchPage(r.url);
      const meta = page.contentType.includes('html') ? extractMetadata(page.body) : null;
      const text = page.contentType.includes('html') ? htmlToText(page.body) : page.body;
      const contentHash = createHash('sha256').update(text).digest('hex');
      const src: CollectedSource = {
        ...base,
        finalUrl: page.finalUrl,
        title: meta?.title ?? r.title,
        publisher: meta?.publisher ?? site,
        author: meta?.author ?? null,
        publishedAt: meta?.publishedAt ?? base.publishedAt,
        modifiedAt: meta?.modifiedAt ?? null,
        contentHash,
        httpStatus: page.status,
        excerpts: [
          ...evidenceExcerpts(text, plan.topic),
          ...specExcerpts(text, plan.topic, meta?.title ?? r.title),
        ],
      };
      // Same content behind different URLs (mirrors, redirects) counts once.
      const dup =
        seenContent.get(contentHash) ??
        sources.find(
          (s) =>
            s.finalUrl && page.finalUrl && normalizeUrl(s.finalUrl) === normalizeUrl(page.finalUrl),
        );
      if (dup) {
        dup.duplicates.push(src.normalizedUrl);
        continue;
      }
      seenContent.set(contentHash, src);
      // The newest date any signal gives: page metadata, or the search provider's own date (for
      // Wikipedia, the last edit). An article created in 2005 and edited last week is current.
      const dates = [src.modifiedAt, src.publishedAt, base.publishedAt]
        .filter((d): d is string => !!d)
        .map((d) => new Date(d).getTime())
        .filter((t) => !Number.isNaN(t));
      const newest = dates.length ? new Date(Math.max(...dates)).toISOString() : null;
      if (plan.maxSourceAgeDays !== null && newest) {
        const ageDays = (now().getTime() - new Date(newest).getTime()) / 86_400_000;
        if (ageDays > plan.maxSourceAgeDays) {
          src.status = 'STALE';
          src.statusReason = `Last updated ${String(Math.round(ageDays))} days ago (limit ${String(plan.maxSourceAgeDays)})`;
        }
      }
      if (src.status === 'OK' && src.excerpts.length === 0) {
        src.status = 'NO_EVIDENCE';
        src.statusReason = 'No passage on the page matches the topic';
      }
      sources.push(src);
    } catch (err) {
      sources.push({
        ...base,
        status: err instanceof UnsafeUrlError ? 'BLOCKED' : 'INACCESSIBLE',
        statusReason:
          err instanceof UnsafeUrlError || err instanceof FetchFailedError
            ? err.message
            : 'Could not be retrieved',
        httpStatus: err instanceof FetchFailedError ? (err.status ?? null) : null,
      });
    }
    await deps.onProgress?.(20 + Math.round(((i + 1) / toFetch.length) * 70));
  }

  return summarize(plan, sources);
}

export function summarize(plan: ResearchPlan, sources: CollectedSource[]): ResearchOutcome {
  const usable = sources.filter((s) => s.status === 'OK');
  const sites = new Set(usable.map((s) => s.site)).size;
  const gaps: string[] = [];
  if (usable.length < plan.minSources)
    gaps.push(`Only ${String(usable.length)} usable source(s); ${String(plan.minSources)} needed`);
  if (sites < plan.minIndependentSites)
    gaps.push(
      `Only ${String(sites)} independent site(s); ${String(plan.minIndependentSites)} needed`,
    );
  return {
    sources,
    usable: usable.length,
    independentSites: sites,
    meetsPlan: gaps.length === 0,
    gaps,
  };
}
