import type { Platform } from '@uvs/shared-types';
import type { TokenCipher } from './crypto.js';
import { missingScopes } from './platforms.js';
import { PlatformError, type SocialAdapter, type TokenSet } from './types.js';

/** The stored fields of a connected account that token handling needs. */
export interface StoredAccount {
  ownerId: string;
  platform: Platform;
  remoteId: string;
  accessTokenEnc: string | null;
  refreshTokenEnc: string | null;
  tokenExpiresAt: Date | null;
  scopes: string[];
}

export interface TokenUpdate {
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  tokenExpiresAt: Date | null;
  refreshExpiresAt: Date | null;
  scopes: string[];
}

/** Associated data for a token: it can only be decrypted as this owner's account on this platform. */
export const tokenContext = (
  a: Pick<StoredAccount, 'ownerId' | 'platform' | 'remoteId'>,
  kind: 'access' | 'refresh',
) => `${a.platform}:${a.ownerId}:${a.remoteId}:${kind}`;

export function sealTokens(
  cipher: TokenCipher,
  a: Pick<StoredAccount, 'ownerId' | 'platform' | 'remoteId'>,
  t: TokenSet,
  keepScopes: string[] = [],
): TokenUpdate {
  return {
    accessTokenEnc: cipher.encrypt(t.accessToken, tokenContext(a, 'access')),
    refreshTokenEnc: t.refreshToken
      ? cipher.encrypt(t.refreshToken, tokenContext(a, 'refresh'))
      : null,
    tokenExpiresAt: t.expiresAt,
    refreshExpiresAt: t.refreshExpiresAt,
    // Some refresh responses omit scopes; keep what was granted.
    scopes: t.scopes.length ? t.scopes : keepScopes,
  };
}

const REFRESH_MARGIN_MS = 5 * 60_000;

/**
 * A usable access token: decrypted, refreshed when it is about to expire, and re-encrypted with
 * the current key after a key rotation. `save` persists any change before the token is used.
 */
export async function accessTokenFor(
  a: StoredAccount,
  cipher: TokenCipher,
  adapter: SocialAdapter,
  save: (u: TokenUpdate) => Promise<void>,
  now = new Date(),
): Promise<{ accessToken: string; scopesMissing: string[] }> {
  if (!a.accessTokenEnc)
    throw new PlatformError('AUTH', 'This account is disconnected; connect it again');
  const access = cipher.decrypt(a.accessTokenEnc, tokenContext(a, 'access'));
  const refresh = a.refreshTokenEnc
    ? cipher.decrypt(a.refreshTokenEnc, tokenContext(a, 'refresh'))
    : null;
  const expiring =
    !!a.tokenExpiresAt && a.tokenExpiresAt.getTime() - now.getTime() < REFRESH_MARGIN_MS;
  if (expiring) {
    const t = await adapter.refresh({ refreshToken: refresh, accessToken: access });
    const u = sealTokens(cipher, a, t, a.scopes);
    await save(u);
    return { accessToken: t.accessToken, scopesMissing: missingScopes(a.platform, u.scopes) };
  }
  if (
    cipher.isStale(a.accessTokenEnc) ||
    (a.refreshTokenEnc && cipher.isStale(a.refreshTokenEnc))
  ) {
    await save(
      sealTokens(cipher, a, {
        accessToken: access,
        refreshToken: refresh,
        expiresAt: a.tokenExpiresAt,
        refreshExpiresAt: null,
        scopes: a.scopes,
      }),
    );
  }
  return { accessToken: access, scopesMissing: missingScopes(a.platform, a.scopes) };
}

/**
 * Key rotation: the stored token fields re-encrypted with the current key, or null when they
 * already use it. Throws if a value was sealed with a key the cipher no longer knows.
 */
export function resealTokens(
  cipher: TokenCipher,
  a: Pick<
    StoredAccount,
    'ownerId' | 'platform' | 'remoteId' | 'accessTokenEnc' | 'refreshTokenEnc'
  >,
): { accessTokenEnc: string | null; refreshTokenEnc: string | null } | null {
  const stale = (v: string | null) => v !== null && cipher.isStale(v);
  if (!stale(a.accessTokenEnc) && !stale(a.refreshTokenEnc)) return null;
  const reseal = (v: string | null, kind: 'access' | 'refresh') =>
    v === null
      ? null
      : cipher.encrypt(cipher.decrypt(v, tokenContext(a, kind)), tokenContext(a, kind));
  return {
    accessTokenEnc: reseal(a.accessTokenEnc, 'access'),
    refreshTokenEnc: reseal(a.refreshTokenEnc, 'refresh'),
  };
}
