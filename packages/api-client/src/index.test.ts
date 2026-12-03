import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient } from './index.js';

describe('createApiClient', () => {
  it('sends csrf header on unsafe methods and parses json', async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    );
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
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'nope' }), { status: 404 }),
      ),
    );
    const api = createApiClient({ baseUrl: 'http://x', fetchImpl });
    await expect(api.get('/a')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    await expect(api.get('/a')).rejects.toBeInstanceOf(ApiError);
  });
});
