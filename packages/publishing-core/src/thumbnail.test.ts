import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkThumbnail, createAdapters, explainYouTubeThumbnailError, YouTubeAdapter } from './index';

const yt = new YouTubeAdapter('id', 'secret').capabilities().thumbnail;
const img = (over: Partial<{ type: string; mimeType: string; size: number; confirmed: boolean }> = {}) => ({
  type: 'IMAGE',
  mimeType: 'image/jpeg',
  size: 500_000,
  confirmed: true,
  ...over,
});

test('YouTube accepts confirmed JPEG/PNG images up to 2 MB', () => {
  assert.deepEqual(checkThumbnail(yt, img()), []);
  assert.deepEqual(checkThumbnail(yt, img({ mimeType: 'image/png', type: 'THUMBNAIL', size: 2 * 1024 * 1024 })), []);
});

test('thumbnail rules reject wrong type, format, size and unconfirmed uploads', () => {
  assert.match(checkThumbnail(yt, img({ mimeType: 'image/webp' }))[0]!, /JPEG or PNG/);
  assert.match(checkThumbnail(yt, img({ size: 2 * 1024 * 1024 + 1 }))[0]!, /at most 2 MB/);
  assert.match(checkThumbnail(yt, img({ confirmed: false }))[0]!, /never completed/);
  const audio = checkThumbnail(yt, img({ type: 'AUDIO', mimeType: 'audio/mpeg' }));
  assert.equal(audio.length, 2);
});

test('review-gated platforms do not offer custom thumbnails', () => {
  const adapters = createAdapters({});
  for (const p of ['INSTAGRAM', 'TIKTOK'] as const) {
    assert.equal(adapters[p].capabilities().thumbnail.supported, false);
    assert.equal(adapters[p].setThumbnail, undefined);
    assert.match(checkThumbnail(adapters[p].capabilities().thumbnail, img())[0]!, /does not accept/);
  }
});

test('YouTube thumbnail errors are explained in actionable terms', () => {
  assert.match(explainYouTubeThumbnailError(403, '{"error":{"errors":[{"reason":"forbidden"}]}}'), /verified/);
  assert.match(explainYouTubeThumbnailError(413, ''), /2 MB/);
  assert.match(explainYouTubeThumbnailError(400, 'invalidImage'), /could not be processed/);
  assert.match(explainYouTubeThumbnailError(404, ''), /could not find/);
  assert.equal(explainYouTubeThumbnailError(500, 'oops'), 'YouTube thumbnail upload failed (500)');
});

test('setThumbnail posts the image to thumbnails.set and surfaces failures', async () => {
  const original = globalThis.fetch;
  const seen: { url: string; init: RequestInit }[] = [];
  let status = 200;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(status === 200 ? '{}' : 'forbidden', { status });
  }) as typeof fetch;
  try {
    const a = new YouTubeAdapter('id', 'secret');
    await a.setThumbnail('tok', 'vid 1', { data: Buffer.from([0xff, 0xd8]), mimeType: 'image/jpeg' });
    assert.match(seen[0]!.url, /\/upload\/youtube\/v3\/thumbnails\/set\?uploadType=media&videoId=vid%201$/);
    assert.equal((seen[0]!.init.headers as Record<string, string>)['content-type'], 'image/jpeg');
    assert.equal((seen[0]!.init.headers as Record<string, string>).authorization, 'Bearer tok');

    status = 403;
    await assert.rejects(a.setThumbnail('tok', 'v', { data: Buffer.from([1]), mimeType: 'image/png' }), /verified/);
  } finally {
    globalThis.fetch = original;
  }
});
