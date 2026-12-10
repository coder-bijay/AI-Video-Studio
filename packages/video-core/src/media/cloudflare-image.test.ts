import { describe, expect, it, vi } from 'vitest';
import {
  CloudflareImageAdapter,
  cloudflareModel,
  cloudflareSize,
  REFERENCE_SIDE,
} from './cloudflare-image.js';
import { createMediaAdapters } from './factory.js';
import { encodePng } from './png.js';
import { MediaProviderError } from './types.js';

const png = () => encodePng(2, 2, () => [255, 0, 0]);
const ok = (image: Uint8Array) =>
  new Response(
    JSON.stringify({ success: true, result: { image: Buffer.from(image).toString('base64') } }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
const fail = (status: number, code: number) =>
  new Response(JSON.stringify({ success: false, errors: [{ code, message: 'secret detail' }] }), {
    status,
  });

describe('CloudflareImageAdapter', () => {
  it('sends klein a multipart form with the size, seed and references', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => ok(png()));
    const a = new CloudflareImageAdapter({ accountId: 'acc 1', apiToken: 'tok', fetchFn });
    expect([a.model, a.maxReferences]).toEqual(['flux-2-klein-4b', 4]);
    const r = await a.generate({
      prompt: 'a small round penguin',
      width: 1080,
      height: 1920,
      seed: 42,
      references: [{ image: png(), mimeType: 'image/png' }],
    });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acc%201/ai/run/@cf/black-forest-labs/flux-2-klein-4b',
    );
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer tok');
    const form = init?.body as FormData;
    expect(form.get('prompt')).toBe('a small round penguin');
    expect([form.get('width'), form.get('height'), form.get('seed')]).toEqual([
      '576',
      '1024',
      '42',
    ]);
    expect(form.get('input_image_0')).toBeInstanceOf(Blob);
    expect(form.get('input_image_1')).toBeNull();
    expect([r.mimeType, r.extension, r.width, r.height]).toEqual(['image/png', 'png', 576, 1024]);
  });

  it('sends schnell JSON and gets a square picture', async () => {
    const fetchFn = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => ok(png()));
    const a = new CloudflareImageAdapter({
      accountId: 'a',
      apiToken: 't',
      model: '@cf/black-forest-labs/flux-1-schnell',
      fetchFn,
    });
    expect(a.maxReferences).toBe(0);
    const r = await a.generate({ prompt: 'p', width: 1080, height: 1920 });
    expect(JSON.parse(fetchFn.mock.calls[0]?.[1]?.body as string)).toEqual({
      prompt: 'p',
      steps: 4,
    });
    expect([r.width, r.height]).toEqual([1024, 1024]);
  });

  it('reports errors safely, without the provider body', async () => {
    const run = (res: Response) =>
      new CloudflareImageAdapter({ accountId: 'a', apiToken: 't', fetchFn: async () => res })
        .generate({ prompt: 'p', width: 100, height: 100 })
        .then(
          () => new MediaProviderError('no error', true),
          (e: unknown) => e as MediaProviderError,
        );
    const used = await run(fail(429, 4006));
    expect([used.message, used.retryable]).toEqual([
      "Today's free image allowance (Cloudflare) is used up; it renews at 00:00 UTC",
      false,
    ]);
    expect((await run(fail(401, 10000))).retryable).toBe(false);
    expect((await run(fail(503, 1))).retryable).toBe(true);
    expect((await run(fail(400, 3030))).message).toBe('The image provider refused this prompt');
    expect((await run(ok(new Uint8Array([1, 2, 3])))).message).toMatch(/unreadable/);
    for (const e of [used, await run(fail(400, 1))]) expect(e.message).not.toContain('secret');
  });

  it('keeps sizes in range and only allows commercial-use models', () => {
    expect(cloudflareSize(1920, 1080)).toEqual({ width: 1024, height: 576 });
    expect(cloudflareSize(REFERENCE_SIDE, REFERENCE_SIDE)).toEqual({ width: 448, height: 448 });
    expect(cloudflareSize(100, 100)).toEqual({ width: 256, height: 256 });
    expect(cloudflareModel('gpt-image-1')).toBe('flux-2-klein-4b');
    expect(cloudflareModel('flux-2-klein-9b')).toBe('flux-2-klein-4b');
    expect(cloudflareModel('flux-1-schnell')).toBe('flux-1-schnell');
  });

  it('is picked when the Cloudflare keys are set and no OpenAI key is', () => {
    const cf = { CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't' };
    const pick = (c: Record<string, string>) => createMediaAdapters(c).image.provider;
    expect(pick({ NODE_ENV: 'production', STOCK_IMAGE_PROVIDER: 'openverse', ...cf })).toBe(
      'cloudflare',
    );
    expect(pick({ IMAGE_PROVIDER: 'openai', ...cf })).toBe('cloudflare');
    expect(pick({ IMAGE_PROVIDER_API_KEY: 'k', ...cf })).toBe('openai');
    expect(pick({ IMAGE_PROVIDER: 'illustration', ...cf })).toBe('illustration');
    expect(pick({ NODE_ENV: 'production' })).toBe('illustration');
  });
});
