export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  /** Returns the CSRF token to send on unsafe methods (double-submit cookie). */
  getCsrfToken?: () => string | undefined;
  fetchImpl?: typeof fetch;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface ApiClient {
  request<T>(
    method: Method,
    path: string,
    body?: unknown,
    init?: { signal?: AbortSignal },
  ): Promise<T>;
  get<T>(path: string, init?: { signal?: AbortSignal }): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
}

/** Typed fetch wrapper for /api/v1. Sends cookies; never handles raw credentials itself. */
export function createApiClient({
  baseUrl,
  getCsrfToken,
  fetchImpl = fetch,
}: ApiClientOptions): ApiClient {
  const root = baseUrl.replace(/\/$/, '');
  async function request<T>(
    method: Method,
    path: string,
    body?: unknown,
    init?: { signal?: AbortSignal },
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET') {
      const token = getCsrfToken?.();
      if (token) headers['X-CSRF-Token'] = token;
    }
    const res = await fetchImpl(`${root}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body === undefined ? null : JSON.stringify(body),
      signal: init?.signal ?? null,
    });
    const text = await res.text();
    const json: unknown = text ? JSON.parse(text) : undefined;
    if (!res.ok) {
      const err = (json ?? {}) as { code?: string; message?: string; details?: unknown };
      throw new ApiError(
        res.status,
        err.code ?? 'HTTP_ERROR',
        err.message ?? res.statusText,
        err.details,
      );
    }
    return json as T;
  }
  return {
    request,
    get: (p, i) => request('GET', p, undefined, i),
    post: (p, b) => request('POST', p, b),
    patch: (p, b) => request('PATCH', p, b),
    delete: (p) => request('DELETE', p),
  };
}
