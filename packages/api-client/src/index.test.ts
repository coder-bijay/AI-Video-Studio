import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, readBrowserCookie } from './index.js';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('createApiClient', () => {
  it('sends csrf header on unsafe methods and parses json', async () => {
    const fetchImpl = vi.fn(() => json({ ok: true }));
    const api = createApiClient({
      baseUrl: 'http://x/api/v1/',
      getCsrfToken: () => 'tok',
      fetchImpl,
    });
    await expect(api.post('/a', { b: 1 })).resolves.toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://x/api/v1/a');
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('tok');
    expect(init.credentials).toBe('include');
  });

  it('throws ApiError with server code', async () => {
    const fetchImpl = vi.fn(() => json({ code: 'NOT_FOUND', message: 'nope' }, 404));
    const api = createApiClient({ baseUrl: 'http://x', fetchImpl });
    await expect(api.get('/a')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    await expect(api.get('/a')).rejects.toBeInstanceOf(ApiError);
  });

  it('refreshes once on 401 and retries; concurrent 401s share one refresh', async () => {
    let authed = false;
    const fetchImpl = vi.fn(() => (authed ? json({ ok: 1 }) : json({ code: 'UNAUTHORIZED' }, 401)));
    const refreshSession = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      authed = true;
      return true;
    });
    const api = createApiClient({ baseUrl: 'http://x', fetchImpl, refreshSession });
    const results = await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(results).toEqual([{ ok: 1 }, { ok: 1 }, { ok: 1 }]);
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it('calls onUnauthenticated when refresh fails', async () => {
    const fetchImpl = vi.fn(() => json({ code: 'UNAUTHORIZED' }, 401));
    const onUnauthenticated = vi.fn();
    const api = createApiClient({
      baseUrl: 'http://x',
      fetchImpl,
      refreshSession: () => Promise.resolve(false),
      onUnauthenticated,
    });
    await expect(api.get('/a')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
  });

  it('does not refresh when noRefresh is set', async () => {
    const fetchImpl = vi.fn(() => json({}, 401));
    const refreshSession = vi.fn(() => Promise.resolve(true));
    const api = createApiClient({ baseUrl: 'http://x', fetchImpl, refreshSession });
    await expect(api.post('/auth/login', {}, { noRefresh: true })).rejects.toMatchObject({
      status: 401,
    });
    expect(refreshSession).not.toHaveBeenCalled();
  });
});

describe('readBrowserCookie', () => {
  it('prefers the __Host- cookie and decodes values', () => {
    expect(readBrowserCookie('uvs_csrf', 'a=1; uvs_csrf=plain; __Host-uvs_csrf=se%2Fcure')).toBe(
      'se/cure',
    );
    expect(readBrowserCookie('uvs_csrf', 'a=1; uvs_csrf=plain')).toBe('plain');
    expect(readBrowserCookie('uvs_csrf', 'a=1')).toBeUndefined();
  });
});
