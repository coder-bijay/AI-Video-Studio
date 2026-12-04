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
