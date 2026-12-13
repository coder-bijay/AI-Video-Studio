import type { ContentCategory, ContentType, RiskLevel } from '@uvs/shared-types';

export interface ResearchPlanInput {
  topic: string;
  title?: string | undefined;
  category: ContentCategory;
  contentType: ContentType | null;
  riskLevel: RiskLevel | null;
  riskSignals?: string[] | undefined;
  entities?: string[] | undefined;
  /** From the resolved project rules (Phase 3). */
  rules: {
    minSourcesPerClaim: number;
    minIndependentSourcesHighRisk: number;
    maxSourceAgeDays: number | null;
  };
}

export interface ResearchPlan {
  topic: string;
  queries: string[];
  /** Minimum usable sources for the report. */
  minSources: number;
  /** Distinct sites required (independence). */
  minIndependentSites: number;
  maxSourceAgeDays: number | null;
  preferredSourceTypes: string[];
  preferredDomains: string[];
  /** Domains never used as evidence. */
  excludedDomains: string[];
  maxSourcesToFetch: number;
  /** Pages the user asked to read (their own site or product page); fetched first. */
  sourceUrls?: string[];
  riskLevel: RiskLevel;
  rationale: string[];
}

/** Category-specific source preferences (P05-QA-02). Ordering only: they never bypass checks. */
export const CATEGORY_SOURCE_PREFERENCES: Record<
  ContentCategory,
  { types: string[]; domains: string[] }
> = {
  AUTOMOTIVE_PRODUCTS: {
    types: [
      'manufacturer specifications',
      'regulator / safety agency data',
      'established automotive press',
    ],
    domains: ['nhtsa.gov', 'euroncap.com', 'wikipedia.org'],
  },
  ANIMALS_NATURE: {
    types: ['natural history museums', 'universities', 'conservation bodies', 'encyclopedias'],
    domains: [
      'nationalgeographic.com',
      'si.edu',
      'britannica.com',
      'iucnredlist.org',
      'wikipedia.org',
    ],
  },
  CHILDRENS_EDUCATION: {
    types: ['educational institutions', 'government education resources', 'encyclopedias'],
    domains: ['britannica.com', 'nasa.gov', 'wikipedia.org'],
  },
  SCIENCE_TECHNOLOGY: {
    types: ['peer-reviewed journals', 'space and science agencies', 'universities'],
    domains: ['nasa.gov', 'nih.gov', 'nature.com', 'science.org', 'usgs.gov', 'wikipedia.org'],
  },
  HISTORY_CULTURE: {
    types: ['academic history sources', 'museums and archives', 'encyclopedias'],
    domains: ['britannica.com', 'unesco.org', 'loc.gov', 'wikipedia.org'],
  },
  ENTERTAINMENT_LIFESTYLE: {
    types: ['official sources', 'established publications'],
    domains: ['wikipedia.org'],
  },
  FICTION_STORYTELLING: {
    types: ['reference works for any real-world facts used'],
    domains: ['wikipedia.org'],
  },
  OTHER: { types: ['reputable reference works', 'official sources'], domains: ['wikipedia.org'] },
};

/** User-generated or opaque platforms are not evidence. */
export const EXCLUDED_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'instagram.com',
  'facebook.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  'quora.com',
  'pinterest.com',
];

const RISK_MIN_SOURCES: Record<RiskLevel, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 3 };
const RISK_MIN_SITES: Record<RiskLevel, number> = { LOW: 1, MEDIUM: 2, HIGH: 2, CRITICAL: 3 };

/**
 * Research plan from topic, category, risk and freshness needs (P05-BE-03). Thresholds take
 * the stricter of the risk defaults and the project's resolved rules.
 */
export function buildResearchPlan(input: ResearchPlanInput): ResearchPlan {
  const risk = input.riskLevel ?? 'MEDIUM';
  const signals = new Set(input.riskSignals ?? []);
  const rationale: string[] = [];
  const pref = CATEGORY_SOURCE_PREFERENCES[input.category];

  let minSources = Math.max(RISK_MIN_SOURCES[risk], input.rules.minSourcesPerClaim);
  let minSites = RISK_MIN_SITES[risk];
  if (risk === 'HIGH' || risk === 'CRITICAL') {
    minSites = Math.max(minSites, input.rules.minIndependentSourcesHighRisk);
    rationale.push(`${risk.toLowerCase()} risk: at least ${String(minSites)} independent sites`);
  }
  minSources = Math.max(minSources, minSites);

  // Freshness: the stricter of the rule and what the topic needs.
  const candidates = [input.rules.maxSourceAgeDays];
  if (signals.has('BREAKING_NEWS')) candidates.push(30);
  if (signals.has('PRODUCT_CLAIMS') || input.category === 'AUTOMOTIVE_PRODUCTS')
    candidates.push(1095);
  if (signals.has('HEALTH_MEDICAL') || signals.has('FINANCIAL')) candidates.push(1825);
  const limits = candidates.filter((n): n is number => n !== null);
  const maxSourceAgeDays = limits.length ? Math.min(...limits) : null;
  if (maxSourceAgeDays !== null)
    rationale.push(`sources must be newer than ${String(maxSourceAgeDays)} days`);

  const base = input.topic.trim();
  const queries = [base];
  // A video title is written for viewers ("Xpulse 210: Buy or Skip? (Manual)"): drop the
  // bracketed notes and punctuation before searching with it.
  const title = searchableTitle(input.title ?? '');
  if (title && title.toLowerCase() !== base.toLowerCase()) queries.push(title);
  for (const e of (input.entities ?? []).slice(0, 2))
    if (!base.toLowerCase().includes(e.toLowerCase())) queries.push(`${e} ${base}`);

  rationale.push(
    `category ${input.category.toLowerCase().replace(/_/g, ' ')}: prefer ${pref.types.join(', ')}`,
  );
  return {
    topic: base,
    queries: [...new Set(queries)].slice(0, 4),
    minSources,
    minIndependentSites: minSites,
    maxSourceAgeDays,
    preferredSourceTypes: pref.types,
    preferredDomains: pref.domains,
    excludedDomains: EXCLUDED_DOMAINS,
    maxSourcesToFetch: Math.min(12, minSources * 3 + 2),
    riskLevel: risk,
    rationale,
  };
}

/** A title as a search query: bracketed notes removed, punctuation turned into spaces. */
export function searchableTitle(title: string): string {
  return title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[:|?!\u2013\u2014"\u201c\u201d]+/g, ' ')
    .replace(/\s+-\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
