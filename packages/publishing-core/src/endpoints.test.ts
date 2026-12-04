import assert from 'node:assert/strict';
import test from 'node:test';
import { GOOGLE_ENDPOINTS, googleEndpoints, YouTubeAdapter } from './index';

test('real Google hosts unless a fake is configured', () => {
  assert.deepEqual(googleEndpoints({}), GOOGLE_ENDPOINTS);
});

test('a loopback fake replaces every Google host', () => {
  const e = googleEndpoints({ YOUTUBE_FAKE_BASE_URL: 'http://127.0.0.1:4599/ignored-path' });
  assert.deepEqual(e, { accounts: 'http://127.0.0.1:4599', oauth: 'http://127.0.0.1:4599', api: 'http://127.0.0.1:4599' });
  const url = new YouTubeAdapter('id', 'secret', e).authorizeUrl('s', 'c', 'http://localhost:3000/cb');
  assert.ok(url.startsWith('http://127.0.0.1:4599/o/oauth2/v2/auth?'));
});

test('the fake is refused in production and off loopback', () => {
  assert.throws(() => googleEndpoints({ YOUTUBE_FAKE_BASE_URL: 'http://localhost:4599', NODE_ENV: 'production' }), /production/);
  assert.throws(() => googleEndpoints({ YOUTUBE_FAKE_BASE_URL: 'https://evil.example.com' }), /loopback/);
  assert.throws(() => googleEndpoints({ YOUTUBE_FAKE_BASE_URL: 'http://localhost.evil.example' }), /loopback/);
  assert.throws(() => googleEndpoints({ YOUTUBE_FAKE_BASE_URL: 'file:///etc/passwd' }), /loopback/);
  assert.throws(() => googleEndpoints({ YOUTUBE_FAKE_BASE_URL: 'not a url' }), /valid URL/);
});
