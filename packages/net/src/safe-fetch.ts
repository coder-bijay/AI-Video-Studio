/**
 * Phase 8 — download a remote file without letting the URL reach inside the network (SSRF).
 *
 * - https only (http only when a caller opts in, e.g. tests).
 * - The address is checked at connect time (custom DNS lookup), so a hostname cannot resolve to
 *   a public IP when checked and a private one when connected (DNS rebinding). Literal IPs in
 *   the URL go through the same check.
 * - Redirects are followed by hand, at most 3, and each hop is checked again.
 * - Size is capped while streaming (Content-Length is not trusted) and the whole download has a
 *   deadline. No cookies or credentials are ever sent.
 * - Used for stock image downloads (strict: 200 only, too large = error) and research page
 *   retrieval (`acceptAnyStatus` + `truncate`: a 404 is recorded, a long page is cut).
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
] as const)
  blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96], // NAT64 (embeds IPv4)
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const)
  blocked.addSubnet(net, bits, 'ipv6');

/** True for addresses on the public internet; false for private, loopback, link-local, etc. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped/compatible (::ffff:10.0.0.1, ::10.0.0.1): judge the embedded IPv4 address.
    const mapped = /^(?:::ffff:|::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPublicAddress(mapped[1]!);
    if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(lower)) return false; // hex-form mapped IPv4: refuse
    return !blocked.check(ip, 'ipv6');
  }
  return false;
}

export class UnsafeUrlError extends Error {}
export class DownloadTooLargeError extends Error {}

export interface SafeFetchOptions {
  maxBytes: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Default ['https:']. */
  protocols?: string[];
  /** Default isPublicAddress. Tests may widen it; production code must not. */
  addressAllowed?: (ip: string) => boolean;
  userAgent?: string;
  accept?: string;
  /** Return non-200 responses (with their status) instead of throwing. */
  acceptAnyStatus?: boolean;
  /** Stop reading at maxBytes and return what was read instead of throwing. */
  truncate?: boolean;
}

export interface SafeFetchResult {
  status: number;
  body: Buffer;
  /** True when the body was cut at maxBytes (only with `truncate`). */
  truncated: boolean;
  contentType: string | null;
  /** URL of the final hop (after redirects). */
  finalUrl: string;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

function guardedLookup(allowed: (ip: string) => boolean) {
  return (hostname: string, options: { all?: boolean }, cb: LookupCb) => {
    dnsLookup(hostname, { all: true }, (err, addresses) => {
      if (err) return cb(err, '');
      const list = addresses;
      // Every address must be public: otherwise the OS could pick a private one on retry.
      const bad = list.find((a) => !allowed(a.address));
      if (bad || list.length === 0) {
        return cb(Object.assign(new UnsafeUrlError(`Refusing to connect to a non-public address for ${hostname}`), { code: 'EUNSAFE' }), '');
      }
      if (options.all) return cb(null, list);
      cb(null, list[0]!.address, list[0]!.family);
    });
  };
}

export async function safeFetch(url: string, opts: SafeFetchOptions): Promise<SafeFetchResult> {
  const protocols = opts.protocols ?? ['https:'];
  const allowed = opts.addressAllowed ?? isPublicAddress;
  const deadline = Date.now() + (opts.timeoutMs ?? 20_000);
  let current = url;
  for (let hop = 0; hop <= (opts.maxRedirects ?? 3); hop++) {
    let u: URL;
    try {
      u = new URL(current);
    } catch {
      throw new UnsafeUrlError('Invalid URL');
    }
    if (!protocols.includes(u.protocol)) throw new UnsafeUrlError(`Only ${protocols.join(', ')} URLs are allowed`);
    if (u.username || u.password) throw new UnsafeUrlError('URLs with credentials are not allowed');
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !allowed(host)) throw new UnsafeUrlError('Refusing to connect to a non-public address');

    const res = await requestOnce(u, opts, allowed, deadline);
    if (res.redirect) {
      current = new URL(res.redirect, u).toString();
      continue;
    }
    return { status: res.status!, body: res.body!, truncated: res.truncated ?? false, contentType: res.contentType ?? null, finalUrl: u.toString() };
  }
  throw new UnsafeUrlError('Too many redirects');
}

function requestOnce(
  u: URL,
  opts: SafeFetchOptions,
  allowed: (ip: string) => boolean,
  deadline: number,
): Promise<{ redirect?: string; status?: number; body?: Buffer; truncated?: boolean; contentType?: string }> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(new Error('Download timed out'));
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.get(
      u,
      {
        lookup: guardedLookup(allowed) as unknown as typeof dnsLookup,
        headers: { 'user-agent': opts.userAgent ?? 'AI-Video-Studio/0.1', accept: opts.accept ?? '*/*' },
        agent: false, // no pooled sockets: every connection goes through the guarded lookup
        timeout: remaining,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ redirect: res.headers.location });
        }
        if (status !== 200 && !opts.acceptAnyStatus) {
          res.resume();
          return reject(new Error(`Download failed with status ${status}`));
        }
        const declared = Number(res.headers['content-length']);
        if (!opts.truncate && Number.isFinite(declared) && declared > opts.maxBytes) {
          res.destroy();
          return reject(new DownloadTooLargeError(`File is larger than ${opts.maxBytes} bytes`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const contentType = res.headers['content-type'] ?? undefined;
        res.on('data', (c: Buffer) => {
          if (size + c.length > opts.maxBytes) {
            if (opts.truncate) {
              chunks.push(c.subarray(0, opts.maxBytes - size));
              res.destroy();
              resolve({ status, body: Buffer.concat(chunks), truncated: true, contentType });
              return;
            }
            res.destroy();
            reject(new DownloadTooLargeError(`File is larger than ${opts.maxBytes} bytes`));
            return;
          }
          size += c.length;
          chunks.push(c);
        });
        res.on('end', () => resolve({ status, body: Buffer.concat(chunks), truncated: false, contentType }));
        res.on('error', reject);
      },
    );
    const timer = setTimeout(() => req.destroy(new Error('Download timed out')), remaining);
    req.on('close', () => clearTimeout(timer));
    req.on('timeout', () => req.destroy(new Error('Download timed out')));
    req.on('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EUNSAFE' ? new UnsafeUrlError(e.message) : e));
  });
}
