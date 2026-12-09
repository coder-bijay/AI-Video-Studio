import { PlatformError } from './types.js';

export interface HttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | URLSearchParams | Uint8Array;
  timeoutMs?: number;
}

export type Fetch = typeof fetch;

/** Maps an HTTP status to an error kind. Provider messages are trimmed and never include the request. */
export function errorFor(status: number, providerMessage: string | undefined, what: string) {
  const msg = `${what} failed${providerMessage ? `: ${providerMessage.slice(0, 200)}` : ` (HTTP ${String(status)})`}`;
  if (status === 401) return new PlatformError('AUTH', msg);
  if (status === 403) return new PlatformError('PERMISSION', msg);
  if (status === 429) return new PlatformError('RATE_LIMIT', msg);
  if (status >= 500) return new PlatformError('UNAVAILABLE', msg);
  if (status >= 400) return new PlatformError('INVALID', msg);
  return new PlatformError('UNKNOWN', msg);
}

const messageOf = (body: unknown): string | undefined => {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as Record<string, unknown>;
  const e = b.error;
  if (typeof e === 'string')
    return typeof b.error_description === 'string' ? b.error_description : e;
  if (e && typeof e === 'object') {
    const m = (e as Record<string, unknown>).message;
    if (typeof m === 'string' && m) return m;
  }
  return typeof b.message === 'string' ? b.message : undefined;
};

const parseJson = (text: string): unknown => {
  try {
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return null;
  }
};

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- callers name the response shape
export async function request<T>(
  f: Fetch,
  url: string,
  what: string,
  o: HttpOptions = {},
): Promise<{ data: T; headers: Headers; status: number }> {
  let res: Response;
  try {
    res = await f(url, {
      method: o.method ?? 'GET',
      headers: o.headers,
      body: o.body as RequestInit['body'],
      signal: AbortSignal.timeout(o.timeoutMs ?? 30_000),
    });
  } catch (err) {
    throw new PlatformError(
      'UNAVAILABLE',
      `${what} failed: ${(err as Error).name === 'TimeoutError' ? 'timed out' : 'network error'}`,
    );
  }
  const text = await res.text();
  const data = parseJson(text);
  if (!res.ok) throw errorFor(res.status, messageOf(data), what);
  // Some APIs (TikTok) report errors in a 200 body.
  const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
  if (err && typeof err === 'object' && err.code && err.code !== 'ok') {
    const kind = /token|auth/i.test(err.code)
      ? 'AUTH'
      : /scope|permission|unaudited|privacy/i.test(err.code)
        ? 'PERMISSION'
        : /rate|limit|spam/i.test(err.code)
          ? 'RATE_LIMIT'
          : 'INVALID';
    throw new PlatformError(kind, `${what} failed: ${(err.message ?? err.code).slice(0, 200)}`);
  }
  return { data: data as T, headers: res.headers, status: res.status };
}

export const expiresIn = (sec: unknown) =>
  typeof sec === 'number' && sec > 0 ? new Date(Date.now() + sec * 1000) : null;

export const form = (o: Record<string, string>) => new URLSearchParams(o);

/** Caption with hashtags appended once each, as the platforms expect. */
export function captionWithTags(caption: string, tags: string[]) {
  const missing = tags
    .map((t) => `#${t.replace(/^#/, '')}`)
    .filter((t) => !caption.toLowerCase().includes(t.toLowerCase()));
  return [caption.trim(), missing.join(' ')].filter(Boolean).join('\n\n');
}
