import { lookup } from 'node:dns/promises';
import { Agent, type Dispatcher, request } from 'undici';
import { isPublicIp } from './ip.js';
import { parsePublicUrl, UnsafeUrlError } from './url.js';

export interface FetchedPage {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  body: string;
  /** Redirect chain, including the final URL. */
  redirects: string[];
}

export class FetchFailedError extends Error {
  override name = 'FetchFailedError';
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
  }
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  /** Override DNS (tests). */
  resolve?: (host: string) => Promise<string[]>;
  /** Override the HTTP dispatcher (tests). */
  dispatcher?: Dispatcher;
}

const ALLOWED_TYPES = /^(text\/html|text\/plain|application\/xhtml\+xml|application\/json)/i;

const defaultResolve = async (host: string) =>
  (await lookup(host, { all: true, order: 'verbatim' })).map((a) => a.address);

/**
 * SSRF-safe GET for untrusted URLs (PRD §15): http(s) on 80/443 only, every resolved address
 * must be public, the connection is pinned to the address that was checked (no DNS rebinding),
 * redirects are re-validated hop by hop, and size, time and content type are bounded.
 */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<FetchedPage> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxBytes ?? 2_000_000;
  const maxRedirects = opts.maxRedirects ?? 3;
  const resolve = opts.resolve ?? defaultResolve;
  const redirects: string[] = [];
  let current = parsePublicUrl(rawUrl);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const host = current.hostname.replace(/^\[|\]$/g, '');
    const addresses = await resolve(host).catch(() => {
      throw new FetchFailedError('Host could not be resolved');
    });
    if (!addresses.length || !addresses.every(isPublicIp)) {
      throw new UnsafeUrlError('URL resolves to a private or reserved address');
    }
    const pinned = addresses[0] ?? '';
    const dispatcher =
      opts.dispatcher ??
      new Agent({
        connect: {
          timeout: timeoutMs,
          // Connect only to the address we validated, whatever DNS says now.
          lookup: (_h, _o, cb) => {
            cb(null, [{ address: pinned, family: pinned.includes(':') ? 6 : 4 }]);
          },
        },
      });
    try {
      const res = await request(current, {
        method: 'GET',
        dispatcher, // undici.request never follows redirects itself; each hop is re-validated here
        headersTimeout: timeoutMs,
        bodyTimeout: timeoutMs,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'user-agent':
            opts.userAgent ?? 'UniversalVideoStudio-Research/1.0 (+source verification)',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
        },
      });
      redirects.push(current.toString());
      if (res.statusCode >= 300 && res.statusCode < 400) {
        const location = res.headers.location;
        await res.body.dump();
        if (typeof location !== 'string')
          throw new FetchFailedError('Redirect without a location', res.statusCode);
        current = parsePublicUrl(new URL(location, current).toString());
        continue;
      }
      if (res.statusCode >= 400) {
        await res.body.dump();
        throw new FetchFailedError(`HTTP ${String(res.statusCode)}`, res.statusCode);
      }
      const contentType = String(res.headers['content-type'] ?? '');
      if (!ALLOWED_TYPES.test(contentType)) {
        await res.body.dump();
        throw new FetchFailedError(
          `Unsupported content type: ${contentType.split(';')[0] ?? 'unknown'}`,
          res.statusCode,
        );
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += (chunk as Buffer).length;
        if (size > maxBytes) {
          res.body.destroy();
          break; // keep what fits: enough for metadata and excerpts
        }
        chunks.push(chunk as Buffer);
      }
      return {
        url: rawUrl,
        finalUrl: current.toString(),
        status: res.statusCode,
        contentType,
        body: Buffer.concat(chunks).toString('utf8'),
        redirects,
      };
    } catch (err) {
      if (err instanceof FetchFailedError || err instanceof UnsafeUrlError) throw err;
      const name = (err as Error).name;
      throw new FetchFailedError(
        name === 'TimeoutError' || name.includes('Timeout') ? 'Timed out' : 'Connection failed',
      );
    } finally {
      if (!opts.dispatcher) void dispatcher.close();
    }
  }
  throw new FetchFailedError('Too many redirects');
}
