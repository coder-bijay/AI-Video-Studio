/**
 * Typed browser/server client for /api/v1. Sends cookies, the CSRF header,
 * and transparently refreshes an expired access token once.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: unknown,
  ) {
    super(message);
  }
}

const BY_STATUS: Record<number, string> = {
  400: 'Some details are not right. Check the form and try again.',
  401: 'Your session ended. Please sign in again.',
  403: 'You don’t have access to that.',
  404: 'Not found. It may have been deleted.',
  409: 'That can’t be done right now. Refresh the page and try again.',
  413: 'That file is too large.',
  429: 'Too many requests at once. Wait a moment and try again.',
  503: 'This is not available right now. Try again shortly.',
};

/** Leftover "null", "undefined", "NaN" or "[object Object]" never reach the person reading. */
export function cleanText(text: string | null | undefined, fallback = 'Something went wrong. Please try again.'): string {
  const t = (text ?? '')
    .replace(/\[object Object\]/g, '')
    .replace(/\b(null|undefined|NaN)\b/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([.,:;!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : fallback;
}

/** A plain-language message for a failed request, whatever shape the server answered in. */
export function errorMessage(status: number, data: unknown): string {
  const body = data && typeof data === 'object' ? (data as { message?: unknown; issues?: unknown }) : null;
  const m = body?.message;
  const fallback = BY_STATUS[status] ?? (status >= 500 ? 'The server had a problem. Please try again in a moment.' : `The request failed (${status}).`);
  if (typeof m === 'string') return cleanText(m, fallback);
  if (Array.isArray(m)) return cleanText(m.filter((x): x is string => typeof x === 'string').join(' '), fallback);
  if (typeof data === 'string' && data.length < 300 && !data.trimStart().startsWith('<')) return cleanText(data, fallback);
  return fallback;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export function createApiClient(baseUrl: string) {
  let refreshing: Promise<boolean> | null = null;

  const refresh = () =>
    (refreshing ??= fetch(`${baseUrl}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'x-requested-with': 'avs' } })
      .then((r) => r.ok)
      .finally(() => setTimeout(() => (refreshing = null), 0)));

  async function request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${baseUrl}${path}`, {
        method,
        credentials: 'include',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'avs' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'Can’t reach the server. Check your connection and try again.', null);
    }
    if (res.status === 401 && retry && !path.startsWith('/auth/')) {
      if (await refresh()) return request<T>(method, path, body, false);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // A proxy's HTML error page or plain text: keep it as text, never a parse error.
      data = text;
    }
    if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, data), data);
    return data as T;
  }

  return {
    get: <T>(p: string) => request<T>('GET', p),
    post: <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
    patch: <T>(p: string, b: unknown) => request<T>('PATCH', p, b),
    put: <T>(p: string, b: unknown) => request<T>('PUT', p, b),
    del: <T>(p: string, b?: unknown) => request<T>('DELETE', p, b),
    /** Subscribe to job progress via SSE. Returns an unsubscribe function. */
    jobEvents(jobId: string, onEvent: (e: { status: string; progress: number; message?: string | null; error?: string | null }) => void) {
      const es = new EventSource(`${baseUrl}/jobs/${jobId}/events`, { withCredentials: true });
      es.onmessage = (m) => onEvent(JSON.parse(m.data as string));
      es.onerror = () => es.close();
      return () => es.close();
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
