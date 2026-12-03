export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  /** Returns the CSRF token to send on unsafe methods (double-submit cookie). */
  getCsrfToken?: () => string | undefined | Promise<string | undefined>;
  /**
   * Called once when a request gets 401. Resolve true if the session was refreshed and the
   * request should be retried. Concurrent 401s share one refresh call.
   */
  refreshSession?: () => Promise<boolean>;
  /** Called when a 401 cannot be recovered (refresh failed or not configured). */
  onUnauthenticated?: () => void;
  fetchImpl?: typeof fetch;
}

export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface RequestInitLite {
  signal?: AbortSignal;
  /** Skip the refresh-and-retry behaviour (used by auth endpoints themselves). */
  noRefresh?: boolean;
}

export interface ApiClient {
  request<T>(method: Method, path: string, body?: unknown, init?: RequestInitLite): Promise<T>;
  get<T>(path: string, init?: RequestInitLite): Promise<T>;
  post<T>(path: string, body?: unknown, init?: RequestInitLite): Promise<T>;
  patch<T>(path: string, body?: unknown, init?: RequestInitLite): Promise<T>;
  put<T>(path: string, body?: unknown, init?: RequestInitLite): Promise<T>;
  delete<T>(path: string, init?: RequestInitLite): Promise<T>;
}

/** Typed fetch wrapper for /api/v1. Sends cookies; never handles raw credentials itself. */
export function createApiClient(opts: ApiClientOptions): ApiClient {
  const { baseUrl, getCsrfToken, refreshSession, onUnauthenticated } = opts;
  const fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const root = baseUrl.replace(/\/$/, '');
  let inflightRefresh: Promise<boolean> | null = null;

  const refreshOnce = () => {
    if (!refreshSession) return Promise.resolve(false);
    inflightRefresh ??= refreshSession()
      .catch(() => false)
      .finally(() => {
        inflightRefresh = null;
      });
    return inflightRefresh;
  };

  async function send(method: Method, path: string, body: unknown, init?: RequestInitLite) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET') {
      const token = await getCsrfToken?.();
      if (token) headers['X-CSRF-Token'] = token;
    }
    return fetchImpl(`${root}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body === undefined ? null : JSON.stringify(body),
      signal: init?.signal ?? null,
    });
  }

  async function request<T>(
    method: Method,
    path: string,
    body?: unknown,
    init?: RequestInitLite,
  ): Promise<T> {
    let res = await send(method, path, body, init);
    if (res.status === 401 && !init?.noRefresh) {
      if (await refreshOnce()) res = await send(method, path, body, init);
      if (res.status === 401) onUnauthenticated?.();
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const err = (json ?? {}) as {
        code?: string;
        message?: string;
        details?: unknown;
        requestId?: string;
      };
      throw new ApiError(
        res.status,
        err.code ?? 'HTTP_ERROR',
        err.message ?? res.statusText,
        err.details,
        err.requestId,
      );
    }
    return json as T;
  }

  return {
    request,
    get: (p, i) => request('GET', p, undefined, i),
    post: (p, b, i) => request('POST', p, b, i),
    patch: (p, b, i) => request('PATCH', p, b, i),
    put: (p, b, i) => request('PUT', p, b, i),
    delete: (p, i) => request('DELETE', p, undefined, i),
  };
}

/** Read a cookie in the browser; tries the __Host- prefixed name used on HTTPS first. */
export function readBrowserCookie(name: string, cookieString: string): string | undefined {
  const wanted = [`__Host-${name}`, name];
  const pairs = cookieString.split(';').map((p) => p.trim().split('='));
  for (const w of wanted) {
    const hit = pairs.find(([k]) => k === w);
    if (hit?.[1]) return decodeURIComponent(hit[1]);
  }
  return undefined;
}
