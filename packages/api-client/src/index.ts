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
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      credentials: 'include',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'avs' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401 && retry && !path.startsWith('/auth/')) {
      if (await refresh()) return request<T>(method, path, body, false);
    }
    const text = await res.text();
    const data: unknown = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const msg = (data as { message?: unknown } | null)?.message;
      throw new ApiError(res.status, typeof msg === 'string' ? msg : `Request failed (${res.status})`, data);
    }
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
