import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { ContentCategory, SourceType } from '@avs/shared-types';

/* --------------------------- SSRF protection -------------------------- */

const PRIVATE_V4: [number, number][] = [
  [0x0a000000, 8], // 10/8
  [0x7f000000, 8], // 127/8
  [0xa9fe0000, 16], // 169.254/16 (cloud metadata)
  [0xac100000, 12], // 172.16/12
  [0xc0a80000, 16], // 192.168/16
  [0x64400000, 10], // 100.64/10
  [0x00000000, 8], // 0/8
];

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const n = ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
    return PRIVATE_V4.some(([base, bits]) => n >>> (32 - bits) === base >>> (32 - bits));
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80');
}

/** Validates a URL before the worker fetches it: http(s) only, public hosts only. */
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

/** Fetch with SSRF checks on every redirect hop, a timeout and a size cap. */
export async function safeFetch(raw: string, opts: { timeoutMs?: number; maxBytes?: number; maxRedirects?: number } = {}): Promise<FetchedPage> {
  const { timeoutMs = 10_000, maxBytes = 2_000_000, maxRedirects = 3 } = opts;
  let current = raw;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const url = await assertPublicUrl(current);
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'AI-Video-Studio-Research/0.1' } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, url).toString();
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer()).subarray(0, maxBytes);
    return { url: url.toString(), status: res.status, accessible: res.ok, contentType: res.headers.get('content-type'), text: buf.toString('utf8') };
  }
  throw new Error('Too many redirects');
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
