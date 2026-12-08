import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TokenCipher } from './crypto.js';
import { resealTokens, sealTokens, tokenContext } from './vault.js';

const key = () => randomBytes(32).toString('base64');
const account = { ownerId: 'o1', platform: 'YOUTUBE' as const, remoteId: 'r1' };

describe('resealTokens (key rotation)', () => {
  it('re-encrypts tokens sealed with a previous key and leaves current ones alone', () => {
    const oldKey = key();
    const newKey = key();
    const sealed = sealTokens(new TokenCipher(oldKey), account, {
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: null,
      refreshExpiresAt: null,
      scopes: [],
    });
    const rotated = new TokenCipher(newKey, [oldKey]);
    const out = resealTokens(rotated, { ...account, ...sealed });
    expect(out).not.toBeNull();
    if (!out?.accessTokenEnc || !out.refreshTokenEnc) throw new Error('expected both tokens');
    expect(rotated.isStale(out.accessTokenEnc)).toBe(false);
    // Readable with only the new key: the old key can now be retired.
    const onlyNew = new TokenCipher(newKey);
    expect(onlyNew.decrypt(out.accessTokenEnc, tokenContext(account, 'access'))).toBe('access-1');
    expect(onlyNew.decrypt(out.refreshTokenEnc, tokenContext(account, 'refresh'))).toBe(
      'refresh-1',
    );
    expect(resealTokens(rotated, { ...account, ...out })).toBeNull();
  });

  it('keeps a missing refresh token missing', () => {
    const oldKey = key();
    const access = new TokenCipher(oldKey).encrypt('a', tokenContext(account, 'access'));
    const out = resealTokens(new TokenCipher(key(), [oldKey]), {
      ...account,
      accessTokenEnc: access,
      refreshTokenEnc: null,
    });
    expect(out?.refreshTokenEnc).toBeNull();
  });

  it('refuses a value sealed with a key that was dropped', () => {
    const lost = new TokenCipher(key()).encrypt('a', tokenContext(account, 'access'));
    expect(() =>
      resealTokens(new TokenCipher(key()), {
        ...account,
        accessTokenEnc: lost,
        refreshTokenEnc: null,
      }),
    ).toThrow(/unknown key/);
  });
});
