/** Every failed request becomes a plain sentence: no "null", no "[object Object]", no parse errors. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, cleanText, createApiClient, errorMessage } from './index';

test('cleanText removes leftover null / undefined / NaN and falls back when nothing is left', () => {
  assert.equal(cleanText('Scene null failed: undefined'), 'Scene failed:');
  assert.equal(cleanText('Took NaN s ( )'), 'Took s');
  assert.equal(cleanText('null'), 'Something went wrong. Please try again.');
  assert.equal(cleanText(undefined, 'Done.'), 'Done.');
  assert.equal(cleanText('Annullment is fine'), 'Annullment is fine', 'only whole words');
});

test('server answers of any shape become a readable message', () => {
  assert.equal(errorMessage(409, { message: 'Project is rendering' }), 'Project is rendering');
  assert.equal(errorMessage(400, { message: ['name is required', 'size must be positive'] }), 'name is required size must be positive');
  assert.equal(errorMessage(400, { message: null }), 'Some details are not right. Check the form and try again.');
  assert.equal(errorMessage(502, '<html>Bad gateway</html>'), 'The server had a problem. Please try again in a moment.');
  assert.equal(errorMessage(429, { message: { nested: true } }), 'Too many requests at once. Wait a moment and try again.');
  assert.equal(errorMessage(418, null), 'The request failed (418).');
});

test('the client never throws a parse error or a raw network error', async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response('<html>502</html>', { status: 502 })) as typeof fetch;
    await assert.rejects(
      createApiClient('http://x').get('/a'),
      (e: unknown) => e instanceof ApiError && e.status === 502 && /server had a problem/.test(e.message),
    );
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    await assert.rejects(createApiClient('http://x').get('/a'), /Can’t reach the server/);
    globalThis.fetch = (async () => new Response('{"ok":true}', { status: 200 })) as typeof fetch;
    assert.deepEqual(await createApiClient('http://x').get('/a'), { ok: true });
  } finally {
    globalThis.fetch = realFetch;
  }
});
