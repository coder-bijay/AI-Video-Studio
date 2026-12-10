import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  captionWithTags,
  createSocialAdapters,
  InstagramAdapter,
  missingScopes,
  MockSocialAdapter,
  needsRefresh,
  accessTokenFor,
  sealTokens,
  type TokenUpdate,
  pkce,
  PlatformError,
  TikTokAdapter,
  TokenCipher,
  YouTubeAdapter,
} from './index.js';

const key = () => randomBytes(32).toString('base64');

describe('TokenCipher (AC-11.2)', () => {
  it('round-trips, binds the context and hides the plaintext', () => {
    const c = new TokenCipher(key());
    const blob = c.encrypt('ya29.secret-token', 'YOUTUBE:owner-1');
    expect(blob).toMatch(/^enc:v1:[0-9a-f]{8}:/);
    expect(blob).not.toContain('secret');
    expect(c.decrypt(blob, 'YOUTUBE:owner-1')).toBe('ya29.secret-token');
    expect(() => c.decrypt(blob, 'YOUTUBE:owner-2')).toThrow();
    // Two encryptions of the same value differ (random IV).
    expect(c.encrypt('x', 'c')).not.toBe(c.encrypt('x', 'c'));
  });

  it('rejects tampering and supports key rotation', () => {
    const oldKey = key();
    const old = new TokenCipher(oldKey);
    const blob = old.encrypt('token', 'ctx');
    const tampered = blob.slice(0, -2) + (blob.endsWith('A') ? 'BB' : 'AA');
    expect(() => old.decrypt(tampered, 'ctx')).toThrow();

    const rotated = new TokenCipher(key(), [oldKey]);
    expect(rotated.decrypt(blob, 'ctx')).toBe('token');
    expect(rotated.isStale(blob)).toBe(true);
    expect(rotated.isStale(rotated.encrypt('token', 'ctx'))).toBe(false);
    expect(() => new TokenCipher(key()).decrypt(blob, 'ctx')).toThrow(/unknown key/);
    expect(() => new TokenCipher('too-short')).toThrow(/32 bytes/);
    expect(new TokenCipher(randomBytes(32).toString('hex')).currentKeyId).toHaveLength(8);
  });
});

describe('platform rules', () => {
  it('lists missing scopes and refresh timing', () => {
    expect(missingScopes('TIKTOK', ['user.info.basic'])).toEqual(['video.publish']);
    expect(
      missingScopes('INSTAGRAM', [
        'instagram_business_basic',
        'instagram_business_content_publish',
      ]),
    ).toEqual([]);
    expect(needsRefresh(new Date(Date.now() + 60_000))).toBe(true);
    expect(needsRefresh(new Date(Date.now() + 3600_000))).toBe(false);
    expect(needsRefresh(null)).toBe(false);
    const { verifier, challenge } = pkce();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).not.toBe(verifier);
  });
  it('appends hashtags once', () => {
    expect(captionWithTags('Cats purr #cats', ['cats', '#science'])).toBe(
      'Cats purr #cats\n\n#science',
    );
  });
  it('only builds adapters for configured platforms', () => {
    const a = createSocialAdapters({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's' });
    expect(a.YOUTUBE?.platform).toBe('YOUTUBE');
    expect(a.INSTAGRAM).toBeNull();
    expect(createSocialAdapters({ SOCIAL_PROVIDER_MODE: 'mock' }).TIKTOK?.mode).toBe('mock');
  });
});

type Call = { url: string; init: RequestInit };
function fakeFetch(
  responses: { status?: number; body?: unknown; headers?: Record<string, string> }[],
) {
  const calls: Call[] = [];
  const f = (url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    const r = responses.shift() ?? { status: 500 };
    return Promise.resolve(
      new Response(r.body === undefined ? '' : JSON.stringify(r.body), {
        status: r.status ?? 200,
        headers: r.headers,
      }),
    );
  };
  return { f: f as unknown as typeof fetch, calls };
}

describe('YouTube adapter', () => {
  it('asks for offline access with PKCE and parses granted scopes', async () => {
    const { f, calls } = fakeFetch([
      {
        body: {
          access_token: 'at',
          refresh_token: 'rt',
          expires_in: 3599,
          scope: 'https://www.googleapis.com/auth/youtube.upload',
        },
      },
    ]);
    const yt = new YouTubeAdapter('cid', 'secret', f);
    const url = new URL(
      yt.authorizeUrl({
        state: 'st',
        codeChallenge: 'ch',
        redirectUri: 'http://localhost:3000/cb',
      }),
    );
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('st');
    expect(url.toString()).not.toContain('secret');
    const t = await yt.exchangeCode({
      code: 'c',
      codeVerifier: 'v',
      redirectUri: 'http://localhost:3000/cb',
    });
    expect(t.refreshToken).toBe('rt');
    expect(missingScopes('YOUTUBE', t.scopes)).toEqual([
      'https://www.googleapis.com/auth/youtube.readonly',
    ]);
    expect((calls[0]?.init.body as URLSearchParams).toString()).toContain('code_verifier=v');
  });

  it('maps a revoked refresh token to an auth error and reads processing status', async () => {
    const { f } = fakeFetch([
      {
        status: 400,
        body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' },
      },
      { body: { items: [{ id: 'vid1', status: { uploadStatus: 'uploaded' } }] } },
      {
        body: {
          items: [
            { id: 'vid1', status: { uploadStatus: 'rejected', rejectionReason: 'duplicate' } },
          ],
        },
      },
    ]);
    const yt = new YouTubeAdapter('cid', 'secret', f);
    await expect(yt.refresh({ refreshToken: 'rt', accessToken: 'at' })).rejects.toMatchObject({
      kind: 'AUTH',
    });
    const ctx = { accessToken: 'at', account: { remoteId: 'ch', handle: null } };
    expect(await yt.status(ctx, 'vid1')).toMatchObject({
      state: 'PROCESSING',
      url: 'https://www.youtube.com/watch?v=vid1',
    });
    expect((await yt.status(ctx, 'vid1')).error).toContain('duplicate');
  });
});

describe('Instagram adapter', () => {
  it('publishes a finished container and returns the permalink', async () => {
    const { f, calls } = fakeFetch([
      { body: { status_code: 'FINISHED' } },
      { body: { id: 'media1' } },
      { body: { permalink: 'https://www.instagram.com/reel/abc/' } },
    ]);
    const ig = new InstagramAdapter('cid', 'secret', f);
    const s = await ig.status(
      { accessToken: 'at', account: { remoteId: 'u1', handle: 'demo' } },
      'container1',
    );
    expect(s).toEqual({
      state: 'PUBLISHED',
      remotePostId: 'media1',
      url: 'https://www.instagram.com/reel/abc/',
    });
    expect(calls[1]?.url).toContain('/u1/media_publish');
  });
});

describe('TikTok adapter', () => {
  it('treats errors inside a 200 body as failures and needs a privacy choice', async () => {
    const { f } = fakeFetch([
      {
        body: {
          data: {},
          error: { code: 'access_token_invalid', message: 'The access token is invalid' },
        },
      },
    ]);
    const tt = new TikTokAdapter('key', 'secret', f);
    await expect(tt.account('bad')).rejects.toMatchObject({ kind: 'AUTH' });
    await expect(
      tt.upload(
        { accessToken: 'at', account: { remoteId: 'o', handle: 'h' } },
        { path: '/nope', sizeBytes: 10, publicUrl: '', durationSec: 5 },
        {
          title: '',
          caption: 'c',
          hashtags: [],
          privacy: null,
          thumbnail: null,
          coverTimeSec: null,
          publishAt: null,
          madeForKids: false,
          aiGenerated: true,
        },
      ),
    ).rejects.toBeInstanceOf(PlatformError);
  });
});

describe('post analytics', () => {
  const ctx = { accessToken: 'at', account: { remoteId: 'r', handle: 'h' } };
  it('reads YouTube statistics, Instagram likes, and TikTok counts when the scope allows', async () => {
    const yt = fakeFetch([
      {
        body: {
          items: [{ statistics: { viewCount: '1200', likeCount: '80', commentCount: '5' } }],
        },
      },
    ]);
    expect(await new YouTubeAdapter('c', 's', yt.f).stats(ctx, 'vid 1')).toEqual({
      views: 1200,
      likes: 80,
      comments: 5,
    });
    expect(yt.calls[0]?.url).toContain('part=statistics&id=vid%201');

    const ig = fakeFetch([{ body: { like_count: 12, comments_count: 3 } }]);
    expect(await new InstagramAdapter('c', 's', ig.f).stats(ctx, 'm1')).toEqual({
      views: null,
      likes: 12,
      comments: 3,
    });
    expect(ig.calls[0]?.url).toContain('fields=like_count%2Ccomments_count');

    const tt = fakeFetch([
      {
        body: {
          data: { videos: [{ view_count: 900, like_count: 70, comment_count: 2 }] },
          error: { code: 'ok' },
        },
      },
      {
        status: 401,
        body: { error: { code: 'scope_not_authorized', message: 'needs video.list' } },
      },
    ]);
    const t = new TikTokAdapter('k', 's', tt.f);
    expect(await t.stats(ctx, '7')).toEqual({ views: 900, likes: 70, comments: 2 });
    expect(JSON.parse(tt.calls[0]?.init.body as string)).toEqual({ filters: { video_ids: ['7'] } });
    // Without the video.list scope the counts stay empty instead of failing.
    expect(await t.stats(ctx, '7')).toEqual({ views: null, likes: null, comments: null });
  });
});

describe('mock adapter', () => {
  it('skips consent, can grant limited scopes and reconciles by marker', async () => {
    const m = new MockSocialAdapter('YOUTUBE');
    const url = new URL(m.authorizeUrl({ state: 's1', redirectUri: 'http://localhost:3000/cb' }));
    expect(url.searchParams.get('state')).toBe('s1');
    const t = await m.exchangeCode({ code: 'mock-limited-1' });
    expect(missingScopes('YOUTUBE', t.scopes)).toHaveLength(1);
    const ctx = { accessToken: t.accessToken, account: { remoteId: 'a', handle: 'h' } };
    m.loseNextUploadResponse = true;
    const since = new Date(Date.now() - 1000);
    await expect(
      m.upload(
        ctx,
        { path: '/v.mp4', sizeBytes: 1, publicUrl: '', durationSec: 5 },
        {
          title: 't',
          caption: 'c',
          hashtags: [],
          privacy: 'public',
          thumbnail: null,
          coverTimeSec: null,
          publishAt: null,
          madeForKids: false,
          aiGenerated: true,
        },
        'uvs-job-1',
      ),
    ).rejects.toMatchObject({ retryable: true });
    // The post was made even though the response was lost: a retry finds it instead of posting again.
    expect(await m.find(ctx, { marker: 'uvs-job-1', caption: 'c' }, since)).toMatchObject({
      state: 'PUBLISHED',
    });
    expect(await m.find(ctx, { marker: 'uvs-job-2', caption: 'c' }, since)).toBeNull();
  });
});

describe('accessTokenFor', () => {
  const base = { ownerId: 'o1', platform: 'TIKTOK' as const, remoteId: 'r1' };
  it('refreshes near expiry and re-encrypts after key rotation', async () => {
    const oldKey = key();
    const old = new TokenCipher(oldKey);
    const m = new MockSocialAdapter('TIKTOK');
    const t = await m.exchangeCode({ code: 'mock-x' });
    const sealed = sealTokens(old, base, t);
    const saves: TokenUpdate[] = [];
    const save = (u: TokenUpdate) => {
      saves.push(u);
      return Promise.resolve();
    };
    const rotated = new TokenCipher(key(), [oldKey]);
    // Fresh token, old key: same token, re-encrypted.
    const a = await accessTokenFor({ ...base, ...sealed }, rotated, m, save);
    expect(a.accessToken).toBe(t.accessToken);
    expect(saves).toHaveLength(1);
    expect(rotated.isStale(saves[0]?.accessTokenEnc ?? '')).toBe(false);
    // Expiring: refreshed.
    const b = await accessTokenFor(
      { ...base, ...sealed, tokenExpiresAt: new Date(Date.now() + 1000) },
      rotated,
      m,
      save,
    );
    expect(b.accessToken).not.toBe(t.accessToken);
    expect(saves).toHaveLength(2);
    // Revoked refresh token: an auth error the caller turns into "reconnect".
    const revoked = sealTokens(old, base, { ...t, refreshToken: 'mock-refresh-revoked' });
    await expect(
      accessTokenFor(
        { ...base, ...revoked, tokenExpiresAt: new Date(Date.now() - 1000) },
        rotated,
        m,
        save,
      ),
    ).rejects.toMatchObject({ kind: 'AUTH' });
  });
});
