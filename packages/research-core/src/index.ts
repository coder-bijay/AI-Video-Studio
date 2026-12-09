import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPublicAddress, safeFetch as netFetch } from '@avs/net';
import type { ContentCategory, SourceType } from '@avs/shared-types';

/* --------------------------- SSRF protection -------------------------- */

/**
 * One address policy for every outbound fetch (`@avs/net`): private, loopback, link-local,
 * metadata, multicast, reserved and IPv4-mapped forms are all refused.
 */
export function isPrivateAddress(ip: string): boolean {
  return !isPublicAddress(ip);
}

/** Early, readable rejection before any work is queued. The fetch itself re-checks at connect time. */
export async function assertPublicUrl(raw: string, resolve: (h: string) => Promise<string[]> = defaultResolve): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http(s) URLs are allowed');
  if (url.username || url.password) throw new Error('Credentials in URLs are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Host is not allowed');
  const addrs = isIP(host) ? [host] : await resolve(host);
  if (addrs.length === 0 || addrs.some(isPrivateAddress)) throw new Error('Host resolves to a private address');
  return url;
}

async function defaultResolve(host: string) {
  return (await lookup(host, { all: true })).map((a) => a.address);
}

export interface FetchedPage {
  url: string;
  status: number;
  accessible: boolean;
  contentType: string | null;
  text: string;
}

/**
 * Retrieves a source page. The address is checked when the socket connects (no DNS-rebinding
 * window between check and fetch) and on every redirect hop; the body is cut at maxBytes while
 * streaming, so a huge page never sits in memory. Non-200 pages are returned as inaccessible.
 */
export async function safeFetch(raw: string, opts: { timeoutMs?: number; maxBytes?: number; maxRedirects?: number } = {}): Promise<FetchedPage> {
  const { timeoutMs = 10_000, maxBytes = 2_000_000, maxRedirects = 3 } = opts;
  await assertPublicUrl(raw);
  const r = await netFetch(raw, {
    protocols: ['http:', 'https:'],
    maxBytes,
    maxRedirects,
    timeoutMs,
    acceptAnyStatus: true,
    truncate: true,
    userAgent: 'AI-Video-Studio-Research/0.1',
    accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
  });
  const ok = r.status >= 200 && r.status < 300;
  return { url: r.finalUrl, status: r.status, accessible: ok, contentType: r.contentType, text: r.body.toString('utf8') };
}

/* --------------------------- Source handling -------------------------- */

const TRACKING = /^(utm_|fbclid|gclid|mc_|ref$|ref_)/i;

/** Canonicalises a URL (drops tracking params, fragment, trailing slash) for dedupe. */
export function canonicalUrl(raw: string): string {
  const u = new URL(raw);
  u.hash = '';
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  const s = u.toString();
  return s.endsWith('/') ? s.slice(0, -1) : s;
}

export const fingerprint = (raw: string) => createHash('sha256').update(canonicalUrl(raw)).digest('hex');

export function dedupeSources<T extends { url: string }>(sources: T[]): T[] {
  const seen = new Set<string>();
  return sources.filter((s) => {
    const f = fingerprint(s.url);
    if (seen.has(f)) return false;
    seen.add(f);
    return true;
  });
}

/** Category-specific source preferences (Phase 5 policy). Higher = preferred. */
export const SOURCE_PREFERENCES: Record<ContentCategory, Partial<Record<SourceType, number>>> = {
  PRODUCTS: { OFFICIAL_DOCUMENTATION: 5, PRIMARY: 4, NEWS: 2, REFERENCE: 2 },
  ANIMALS_NATURE: { INSTITUTION: 5, PEER_REVIEWED: 5, REFERENCE: 3 },
  CHILDRENS_EDUCATION: { INSTITUTION: 5, REFERENCE: 4, PEER_REVIEWED: 4 },
  SCIENCE_TECHNOLOGY: { PEER_REVIEWED: 5, OFFICIAL_DOCUMENTATION: 4, INSTITUTION: 4 },
  HISTORY_CULTURE: { INSTITUTION: 5, REFERENCE: 4, PEER_REVIEWED: 4 },
  ENTERTAINMENT_LIFESTYLE: { PRIMARY: 4, NEWS: 3, REFERENCE: 3 },
  FICTION_STORYTELLING: {},
  OTHER: { PRIMARY: 4, INSTITUTION: 4, REFERENCE: 3 },
};

export function rankSources<T extends { type: SourceType }>(sources: T[], category: ContentCategory): T[] {
  const pref = SOURCE_PREFERENCES[category];
  return [...sources].sort((a, b) => (pref[b.type] ?? 0) - (pref[a.type] ?? 0));
}

/** Pull a readable excerpt out of HTML without a DOM dependency. */
export function extractText(html: string, max = 4000): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** How much page text is kept per source (the judge gets the parts that matter, see relevantExcerpt). */
export const PAGE_TEXT_MAX = 200_000;

const stemsOf = (text: string) =>
  new Set(
    text
      .toLocaleLowerCase()
      .split(/[^\p{L}\p{N}\p{M}]+/u)
      // Short Latin words (the, and, of) carry no topic; other scripts keep shorter words.
      .filter((w) => (/^[a-z0-9]+$/.test(w) ? w.length >= 4 : w.length >= 2))
      .map((w) => w.slice(0, 5)),
  );

/**
 * The parts of a page that talk about one claim, at most `max` characters, in page order.
 * Pages often start with menus and banners, so the first few thousand characters can miss the
 * article: windows are scored by how many of the claim's words they contain and the best kept.
 */
export function relevantExcerpt(text: string, claim: string, max = 4000): string {
  if (text.length <= max) return text;
  const want = stemsOf(claim);
  const size = 800;
  const step = 400;
  const windows: { start: number; score: number }[] = [];
  for (let start = 0; start < text.length; start += step) {
    const seen = stemsOf(text.slice(start, start + size));
    let score = 0;
    for (const w of want) if (seen.has(w)) score++;
    windows.push({ start, score });
    if (start + size >= text.length) break;
  }
  if (!windows.some((w) => w.score > 0)) return text.slice(0, max);
  const picked: { start: number; end: number }[] = [];
  let total = 0;
  for (const w of [...windows].sort((a, b) => b.score - a.score || a.start - b.start)) {
    if (w.score === 0 || total >= max) break;
    const end = Math.min(text.length, w.start + size);
    if (picked.some((p) => w.start < p.end && end > p.start)) continue;
    picked.push({ start: w.start, end });
    total += end - w.start;
  }
  return picked
    .sort((a, b) => a.start - b.start)
    .map((p) => text.slice(p.start, p.end).trim())
    .join(' … ')
    .slice(0, max);
}

/* ------------------------ every figure must match ------------------------ */

/**
 * The numbers in a text, normalised so the same figure matches however it is written: thousands
 * separators go ("8,09,900" and "809,900" → "809900"), a decimal point stays ("249.07").
 */
export function figuresIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const raw = m[0].replace(/[.,]$/, '');
    // Commas followed by 2–3 digits group thousands (including the Indian lakh style).
    const n = raw.replace(/,(?=\d{2,3}(?:\D|$|,))/g, '').replace(/,/g, '.');
    out.add(n.replace(/\.0+$/, '').replace(/^0+(?=\d)/, ''));
  }
  return [...out];
}

/**
 * The claim's figures that the page text does not state. Numbers in the subject's own name ("250"
 * in "KTM 250 Adventure") do not count: sharing them proves nothing about the rest of the claim.
 */
export function missingFigures(claim: string, page: string, subject = ''): string[] {
  const name = new Set(figuresIn(subject));
  const onPage = new Set(figuresIn(page));
  return figuresIn(claim).filter((n) => !name.has(n) && !onPage.has(n));
}

/**
 * An AI judge's "supports" only stands when every figure of the claim is on the page it read; else
 * the page is context at most. A model's reading is never enough on its own for a number.
 */
export function guardSupport<R extends string>(relation: R, claim: string, page: string, subject = ''): { relation: R | 'CONTEXT'; missing: string[] } {
  if (relation !== 'SUPPORTS') return { relation, missing: [] };
  const missing = missingFigures(claim, page, subject);
  return missing.length ? { relation: 'CONTEXT', missing } : { relation, missing };
}

/* --------------------------- copyright safety --------------------------- */

export { CREATOR_PLATFORM_HOSTS, isCreatorPlatformUrl } from '@avs/shared-types';

/** Words in a row that count as copied wording (short common phrases are fine; this is a sentence). */
export const COPY_RUN_WORDS = 10;

const copyWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const runHash = (words: string[]) => createHash('sha1').update(words.join(' ')).digest('hex').slice(0, 16);

/**
 * Fingerprints of a source's wording: one short hash per run of COPY_RUN_WORDS words. Stored with
 * the source (not the text itself), so a script can later be checked for copied passages.
 */
export function passageHashes(text: string, max = 6000): string[] {
  const w = copyWords(text);
  const out = new Set<string>();
  for (let i = 0; i + COPY_RUN_WORDS <= w.length && out.size < max; i++) out.add(runHash(w.slice(i, i + COPY_RUN_WORDS)));
  return [...out];
}

/** Passages of `text` that repeat a source word for word (each merged run, lower-cased). */
export function copiedPassages(text: string, hashes: ReadonlySet<string>): string[] {
  const w = copyWords(text);
  const runs: string[] = [];
  let start = -1;
  let end = -1;
  for (let i = 0; i + COPY_RUN_WORDS <= w.length; i++) {
    if (!hashes.has(runHash(w.slice(i, i + COPY_RUN_WORDS)))) continue;
    if (start >= 0 && i <= end) end = i + COPY_RUN_WORDS;
    else {
      if (start >= 0) runs.push(w.slice(start, end).join(' '));
      [start, end] = [i, i + COPY_RUN_WORDS];
    }
  }
  if (start >= 0) runs.push(w.slice(start, end).join(' '));
  return runs;
}
