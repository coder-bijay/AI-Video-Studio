import { createHash } from 'node:crypto';

const TRACKING =
  /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref|ref_src|_ga|yclid)$/i;

export class UnsafeUrlError extends Error {
  override name = 'UnsafeUrlError';
}

/** Parse and check a URL is http(s) on a standard port, with no credentials. */
export function parsePublicUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new UnsafeUrlError('Not a valid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    throw new UnsafeUrlError('Only http and https URLs are allowed');
  if (u.username || u.password) throw new UnsafeUrlError('URLs with credentials are not allowed');
  if (u.port && u.port !== '80' && u.port !== '443')
    throw new UnsafeUrlError('Only ports 80 and 443 are allowed');
  const host = u.hostname.toLowerCase();
  if (
    !host.includes('.') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'localhost'
  ) {
    throw new UnsafeUrlError('Internal host names are not allowed');
  }
  return u;
}

/**
 * Canonical form used for de-duplication: lower-case host without "www.", no fragment,
 * no tracking parameters, sorted query, no trailing slash, https and http treated alike.
 */
export function normalizeUrl(raw: string): string {
  const u = new URL(raw);
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
  const path = u.pathname.replace(/\/+$/, '') || '';
  return `${host}${path}${query}`;
}

export const urlFingerprint = (raw: string) =>
  createHash('sha256').update(normalizeUrl(raw)).digest('hex');

/** Registrable-ish domain used for independence checks (last two labels, or three for ccTLD pairs). */
export function siteOf(raw: string): string {
  const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
  const parts = host.split('.');
  const twoLevelTld = /^(co|com|org|gov|ac|edu|net)\.[a-z]{2}$/.test(parts.slice(-2).join('.'));
  return parts.slice(twoLevelTld ? -3 : -2).join('.');
}
