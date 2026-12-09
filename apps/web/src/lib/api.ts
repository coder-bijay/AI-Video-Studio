import { createApiClient, readBrowserCookie } from '@uvs/api-client';

/** Same-origin path (rewritten to the API by next.config.ts). */
export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? '/api/v1';

let csrfPromise: Promise<string | undefined> | null = null;

/** Returns the CSRF token from its cookie, fetching one from the API the first time. */
export async function getCsrfToken(): Promise<string | undefined> {
  if (typeof document === 'undefined') return undefined;
  const existing = readBrowserCookie('uvs_csrf', document.cookie);
  if (existing) return existing;
  csrfPromise ??= fetch(`${API_BASE_URL}/auth/csrf`, { credentials: 'include' })
    .then((r) => r.json() as Promise<{ csrfToken?: string }>)
    .then((b) => b.csrfToken)
    .finally(() => {
      csrfPromise = null;
    });
  return csrfPromise;
}

async function refreshSession(): Promise<boolean> {
  const token = await getCsrfToken();
  const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: token ? { 'X-CSRF-Token': token } : {},
  });
  return res.ok;
}

export function redirectToLogin() {
  if (typeof window === 'undefined') return;
  const here = window.location.pathname + window.location.search;
  if (window.location.pathname === '/login') return;
  window.location.assign(`/login?next=${encodeURIComponent(here)}`);
}

export const api = createApiClient({
  baseUrl: API_BASE_URL,
  getCsrfToken,
  refreshSession,
  onUnauthenticated: redirectToLogin,
});

/** Only allow same-site relative redirects after login (no open redirects). */
export function safeNextPath(next: string | null | undefined): string {
  if (!next?.startsWith('/') || next.startsWith('//') || next.startsWith('/\\'))
    return '/dashboard';
  return next;
}
