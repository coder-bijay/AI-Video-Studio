import { describe, expect, it } from 'vitest';
import { TokenCipher } from './crypto.js';
import {
  appKeySource,
  appSecretContext,
  SocialAdapterRegistry,
  type StoredAppCredential,
  withStoredAppKeys,
} from './app-credentials.js';

const KEY = 'a'.repeat(64);
const cipher = new TokenCipher(KEY);
const saved = (
  platform: StoredAppCredential['platform'],
  id = 'saved-id',
): StoredAppCredential => ({
  platform,
  clientId: id,
  clientSecretEnc: cipher.encrypt('saved-secret', appSecretContext(platform)),
});

describe('app keys saved in the app', () => {
  it('fill in platforms the environment leaves unset; the environment always wins', () => {
    const base = { GOOGLE_CLIENT_ID: 'env-id', GOOGLE_CLIENT_SECRET: 'env-secret' };
    const c = withStoredAppKeys(base, [saved('YOUTUBE'), saved('TIKTOK')], cipher);
    expect(c.GOOGLE_CLIENT_ID).toBe('env-id');
    expect(c.TIKTOK_CLIENT_KEY).toBe('saved-id');
    expect(c.TIKTOK_CLIENT_SECRET).toBe('saved-secret');
    expect(appKeySource(base, 'YOUTUBE', [saved('YOUTUBE')])).toBe('env');
    expect(appKeySource(base, 'TIKTOK', [saved('TIKTOK')])).toBe('saved');
    expect(appKeySource(base, 'INSTAGRAM', [])).toBe('none');
  });

  it('a secret sealed for one platform does not open for another, and an unreadable one is skipped', () => {
    const swapped = { ...saved('TIKTOK'), platform: 'INSTAGRAM' as const };
    const c = withStoredAppKeys({}, [swapped], cipher);
    expect(c.INSTAGRAM_CLIENT_ID).toBeUndefined();
    const other = withStoredAppKeys({}, [saved('TIKTOK')], new TokenCipher('b'.repeat(64)));
    expect(other.TIKTOK_CLIENT_KEY).toBeUndefined();
    expect(withStoredAppKeys({}, [saved('TIKTOK')], null).TIKTOK_CLIENT_KEY).toBeUndefined();
  });

  it('the registry picks up a saved key within its refresh time, or at once after invalidate', async () => {
    let rows: StoredAppCredential[] = [];
    let t = 0;
    const r = new SocialAdapterRegistry(
      {},
      () => Promise.resolve(rows),
      cipher,
      30_000,
      () => t,
    );
    expect((await r.current()).TIKTOK).toBeNull();
    rows = [saved('TIKTOK')];
    t = 10_000;
    expect((await r.current()).TIKTOK).toBeNull();
    t = 31_000;
    expect((await r.current()).TIKTOK).not.toBeNull();
    rows = [];
    r.invalidate();
    expect((await r.current()).TIKTOK).toBeNull();
  });

  it('keeps the last adapters when the database cannot be read', async () => {
    let fail = false;
    let t = 0;
    const r = new SocialAdapterRegistry(
      {},
      () => (fail ? Promise.reject(new Error('db down')) : Promise.resolve([saved('YOUTUBE')])),
      cipher,
      1,
      () => t,
    );
    expect((await r.current()).YOUTUBE).not.toBeNull();
    fail = true;
    t = 100;
    expect((await r.current()).YOUTUBE).not.toBeNull();
  });
});
