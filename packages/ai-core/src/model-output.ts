import { z } from 'zod';
import { ClaimType, ContentCategory, ContentType, EvidenceRelation, LANGUAGE_CODES, LANGUAGES, RiskLevel, type Language } from '@avs/shared-types';

/**
 * Models (small local ones especially) answer with "Animals & Nature", "low", "true" or leave
 * fields out. Their replies are normalised here before anything reaches the database, and every
 * fallback leans to the stricter side: unknown claims count as FACTUAL and mandatory (they need a
 * source), unknown risk is MEDIUM, and an unclear evidence verdict is only CONTEXT, never support.
 */
const code = (v: unknown) =>
  typeof v === 'string'
    ? v
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]+/g, '_')
        .replace(/^_|_$/g, '')
    : v;
const looseEnum = <T extends string>(values: readonly [T, ...T[]], fallback: T) => z.preprocess(code, z.enum(values)).catch(fallback);
const values = <T extends Record<string, string>>(o: T) => Object.values(o) as [T[keyof T], ...T[keyof T][]];
const bool = (fallback: boolean) =>
  z.preprocess((v) => (typeof v === 'string' ? ['true', 'yes', '1'].includes(v.trim().toLowerCase()) : v), z.boolean()).catch(fallback);

const CATEGORY_ALIASES: Record<string, ContentCategory> = {
  ANIMALS: 'ANIMALS_NATURE',
  NATURE: 'ANIMALS_NATURE',
  ANIMALS_AND_NATURE: 'ANIMALS_NATURE',
  WILDLIFE: 'ANIMALS_NATURE',
  EDUCATION: 'CHILDRENS_EDUCATION',
  CHILDREN_S_EDUCATION: 'CHILDRENS_EDUCATION',
  KIDS: 'CHILDRENS_EDUCATION',
  SCIENCE: 'SCIENCE_TECHNOLOGY',
  TECHNOLOGY: 'SCIENCE_TECHNOLOGY',
  HISTORY: 'HISTORY_CULTURE',
  CULTURE: 'HISTORY_CULTURE',
  FICTION: 'FICTION_STORYTELLING',
  STORY: 'FICTION_STORYTELLING',
  STORYTELLING: 'FICTION_STORYTELLING',
};
const category = z
  .preprocess(
    (v) => {
      const c = code(v);
      return typeof c === 'string' ? (CATEGORY_ALIASES[c] ?? c) : c;
    },
    z.enum(values(ContentCategory)),
  )
  .catch('OTHER');

/** "ne", "NE", "ne-NP", "Nepali" → "ne"; anything unknown → "en". */
export function toLanguage(v: unknown): Language {
  if (typeof v !== 'string') return 'en';
  const s = v.trim().toLowerCase();
  const hit = LANGUAGES.find((l) => l.code === s || l.code === s.split(/[-_]/)[0] || l.name.toLowerCase() === s || l.name.toLowerCase().split(' (')[0] === s);
  return hit?.code ?? 'en';
}

export const ClassificationReplySchema = (prompt: string) =>
  z.object({
    contentType: looseEnum(values(ContentType), 'FACTUAL'),
    category,
    audience: z.string().min(1).catch('general'),
    language: z.preprocess(toLanguage, z.enum(LANGUAGE_CODES)),
    timeSensitive: bool(false),
    riskLevel: looseEnum(values(RiskLevel), 'MEDIUM'),
    topic: z.string().min(1).catch(prompt.slice(0, 80)),
    needsClarification: bool(false),
  });

const ClaimReply = z.object({
  text: z.string().trim().min(3).max(500),
  type: looseEnum(values(ClaimType), 'FACTUAL'),
  mandatory: bool(true),
  riskLevel: looseEnum(values(RiskLevel), 'MEDIUM'),
  timeSensitive: bool(false),
});
export type ClaimReply = z.infer<typeof ClaimReply>;

/** Keeps the well-formed claims; a reply with none left is an error, not an empty fact list. */
export function parseClaimsReply(raw: unknown): ClaimReply[] {
  const list = z
    .object({ claims: z.array(z.unknown()) })
    .catch({ claims: [] })
    .parse(raw).claims;
  const claims = list.flatMap((c) => {
    // Some models answer with bare strings instead of objects.
    const r = ClaimReply.safeParse(typeof c === 'string' ? { text: c } : c);
    return r.success ? [r.data] : [];
  });
  if (list.length > 0 && claims.length === 0) throw new Error('The text AI returned no usable facts; try again');
  return claims;
}

const RELATION_ALIASES: Record<string, EvidenceRelation> = {
  SUPPORT: 'SUPPORTS',
  SUPPORTED: 'SUPPORTS',
  CONTRADICT: 'CONTRADICTS',
  CONTRADICTED: 'CONTRADICTS',
};

export const EvidenceReplySchema = z.object({
  relation: z
    .preprocess(
      (v) => {
        const c = code(v);
        return typeof c === 'string' ? (RELATION_ALIASES[c] ?? c) : c;
      },
      z.enum(values(EvidenceRelation)),
    )
    .catch('CONTEXT'),
  summary: z.string().catch(''),
  locator: z.string().optional().catch(undefined),
});

const SuggestedPageSchema = z.object({ url: z.string().trim(), title: z.string().trim().catch('') });

/** Keeps only well-formed public https page URLs (at most 5, no duplicates); anything else is dropped. */
export function parseSuggestedPages(raw: unknown): { url: string; title: string }[] {
  const list = z.object({ sources: z.array(z.unknown()) }).safeParse(raw);
  if (!list.success) return [];
  const seen = new Set<string>();
  const out: { url: string; title: string }[] = [];
  for (const item of list.data.sources) {
    const p = SuggestedPageSchema.safeParse(item);
    if (!p.success) continue;
    let u: URL;
    try {
      u = new URL(p.data.url);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) continue;
    u.hash = '';
    if (seen.has(u.href)) continue;
    seen.add(u.href);
    out.push({ url: u.href, title: p.data.title });
    if (out.length === 5) break;
  }
  return out;
}
