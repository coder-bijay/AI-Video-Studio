import type { CookieOptions, Response } from 'express';

export interface CookieNames {
  access: string;
  refresh: string;
  csrf: string;
}

/**
 * Secure deployments use the __Host- prefix: the browser then enforces Secure, Path=/ and
 * no Domain attribute, so a sibling subdomain cannot set or overwrite these cookies.
 */
export function cookieNames(secure: boolean): CookieNames {
  const p = secure ? '__Host-' : '';
  return { access: `${p}uvs_at`, refresh: `${p}uvs_rt`, csrf: `${p}uvs_csrf` };
}

export interface IssuedTokens {
  accessToken: string;
  accessMaxAgeSec: number;
  refreshToken: string;
  refreshMaxAgeSec: number;
}

const base = (secure: boolean): CookieOptions => ({ secure, sameSite: 'lax', path: '/' });

export function setAuthCookies(
  res: Response,
  names: CookieNames,
  secure: boolean,
  t: IssuedTokens,
) {
  res.cookie(names.access, t.accessToken, {
    ...base(secure),
    httpOnly: true,
    maxAge: t.accessMaxAgeSec * 1000,
  });
  res.cookie(names.refresh, t.refreshToken, {
    ...base(secure),
    httpOnly: true,
    maxAge: t.refreshMaxAgeSec * 1000,
  });
}

/** CSRF token cookie is readable by the web app (double-submit pattern), never HttpOnly. */
export function setCsrfCookie(res: Response, names: CookieNames, secure: boolean, token: string) {
  res.cookie(names.csrf, token, { ...base(secure), httpOnly: false, maxAge: 12 * 3600 * 1000 });
}

export function clearAuthCookies(res: Response, names: CookieNames, secure: boolean) {
  res.clearCookie(names.access, base(secure));
  res.clearCookie(names.refresh, base(secure));
}
