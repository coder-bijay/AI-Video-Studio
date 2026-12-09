import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createAdapters, envAppPlatforms, InstagramAdapter, isPrivateHost, TikTokAdapter, tiktokChunks } from './index';

type Call = { url: string; method: string; body: string; headers: Record<string, string> };
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Routes fetch calls to handlers by "METHOD path" prefix and records them. */
function fakeFetch(routes: Record<string, (c: Call) => unknown | Response>) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const body =
      init.body instanceof URLSearchParams
        ? init.body.toString()
        : typeof init.body === 'string'
          ? init.body
          : init.body
            ? `<${(init.body as Uint8Array).length} bytes>`
            : '';
    const call: Call = { url, method: init.method ?? 'GET', body, headers: Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {})) };
    calls.push(call);
    const path = new URL(url).pathname;
    const key = Object.keys(routes).find((k) => `${call.method} ${path}`.startsWith(k));
    if (!key) return new Response(JSON.stringify({ error: { message: `no route ${call.method} ${path}` } }), { status: 404 });
    const out = routes[key]!(call);
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 });
  }) as typeof fetch;
  return calls;
}

const req = {
  videoUrl: 'http://minio:9000/v.mp4',
  publicVideoUrl: 'https://cdn.example.com/v.mp4',
  title: 'T',
  description: 'Lions!',
  hashtags: ['#lions'],
  privacy: 'public' as const,
  idempotencyKey: 'k',
};

test('owner keys win over .env keys; .env is the fallback', () => {
  const env = { GOOGLE_CLIENT_ID: 'env-id', GOOGLE_CLIENT_SECRET: 'env-secret' };
  assert.equal(createAdapters(env).YOUTUBE.capabilities().configured, true);
  assert.equal(createAdapters({}).INSTAGRAM.capabilities().configured, false);
  const ig = createAdapters({}, { INSTAGRAM: { clientId: 'ig', clientSecret: 's' } }).INSTAGRAM;
  assert.equal(ig.capabilities().configured, true);
  assert.match(ig.authorizeUrl('st', 'ch', 'https://x.test/cb'), /client_id=ig/);
  const yt = createAdapters(env, { YOUTUBE: { clientId: 'mine', clientSecret: 'x' } }).YOUTUBE;
  assert.match(yt.authorizeUrl('st', 'ch', 'https://x.test/cb'), /client_id=mine/);
  assert.deepEqual(envAppPlatforms({ ...env, TIKTOK_CLIENT_KEY: 'only-key' }), ['YOUTUBE']);
});

test('Instagram: sign-in swaps for a 60-day token and names the account', async () => {
  const calls = fakeFetch({
    'POST /oauth/access_token': () => ({
      data: [{ access_token: 'short', user_id: 17841, permissions: 'instagram_business_basic,instagram_business_content_publish' }],
    }),
    'GET /access_token': () => ({ access_token: 'long', expires_in: 5184000 }),
    'GET /v22.0/me': () => ({ user_id: '17841', username: 'motoupdates' }),
  });
  const t = await new InstagramAdapter('id', 'secret').exchangeCode('code', 'v', 'https://x.test/cb');
  assert.equal(t.accessToken, 'long');
  assert.equal(t.refreshToken, 'long');
  assert.equal(t.displayName, '@motoupdates');
  assert.equal(t.remoteAccountId, '17841');
  assert.deepEqual(t.scopes, ['instagram_business_basic', 'instagram_business_content_publish']);
  assert.match(calls[1]!.url, /grant_type=ig_exchange_token/);
});

test('Instagram: creates a Reels container, waits for it, publishes', async () => {
  let checks = 0;
  const calls = fakeFetch({
    'GET /v22.0/me': () => ({ user_id: '17841' }),
    'POST /v22.0/17841/media_publish': () => ({ id: 'm1' }),
    'POST /v22.0/17841/media': () => ({ id: 'c1' }),
    'GET /v22.0/c1': () => ({ status_code: ++checks < 2 ? 'IN_PROGRESS' : 'FINISHED' }),
    'GET /v22.0/m1': () => ({ permalink: 'https://www.instagram.com/reel/abc/' }),
  });
  const r = await new InstagramAdapter('id', 'secret', { pollMs: 0 }).publish('tok', req);
  assert.deepEqual(r, { remoteId: 'm1', url: 'https://www.instagram.com/reel/abc/', status: 'PUBLISHED' });
  const create = calls.find((c) => c.url.endsWith('/17841/media'))!;
  assert.match(create.body, /media_type=REELS/);
  assert.match(create.body, /video_url=https%3A%2F%2Fcdn\.example\.com/);
  assert.match(create.body, /caption=Lions%21%0A%0A%23lions/);
});

test('Instagram: refuses non-public posts and storage the internet cannot reach', async () => {
  const calls = fakeFetch({});
  const ig = new InstagramAdapter('id', 'secret', { pollMs: 0 });
  await assert.rejects(ig.publish('tok', { ...req, privacy: 'private' }), /always public/);
  await assert.rejects(ig.publish('tok', { ...req, publicVideoUrl: 'http://localhost:9000/v.mp4' }), /reachable from the internet/);
  await assert.rejects(ig.publish('tok', { ...req, publicVideoUrl: undefined }), /reachable from the internet/);
  assert.equal(calls.length, 0, 'nothing is sent to Instagram');
});

test('Instagram: a failed container surfaces the reason', async () => {
  fakeFetch({
    'GET /v22.0/me': () => ({ user_id: '1' }),
    'POST /v22.0/1/media': () => ({ id: 'c' }),
    'GET /v22.0/c': () => ({ status_code: 'ERROR', status: 'Video format not supported' }),
  });
  await assert.rejects(new InstagramAdapter('id', 's', { pollMs: 0 }).publish('t', req), /Video format not supported/);
});

test('platform error messages are shown, tokens are not', async () => {
  fakeFetch({ 'POST /oauth/access_token': () => new Response(JSON.stringify({ error_message: 'Invalid redirect_uri' }), { status: 400 }) });
  await assert.rejects(new InstagramAdapter('id', 's').exchangeCode('c', 'v', 'https://x.test/cb'), /Instagram sign-in failed \(400\): Invalid redirect_uri/);
});

test('TikTok: sign-in and refresh', async () => {
  fakeFetch({
    'POST /v2/oauth/token/': (c) =>
      c.body.includes('grant_type=refresh_token')
        ? { access_token: 'a2', expires_in: 86400, open_id: 'o', refresh_token: 'r2' }
        : { access_token: 'a1', expires_in: 86400, open_id: 'open-1', refresh_token: 'r1', scope: 'user.info.basic,video.publish' },
    'GET /v2/user/info/': () => ({ data: { user: { open_id: 'open-1', display_name: 'MotoUpdates' } }, error: { code: 'ok' } }),
  });
  const tt = new TikTokAdapter('key', 'secret');
  const t = await tt.exchangeCode('code', 'v', 'https://x.test/cb');
  assert.equal(t.remoteAccountId, 'open-1');
  assert.equal(t.displayName, 'MotoUpdates');
  assert.equal(t.refreshToken, 'r1');
  assert.equal((await tt.refresh('r1')).refreshToken, 'r2');
  assert.match(
    tt.authorizeUrl('st', 'ch', 'https://x.test/cb'),
    /^https:\/\/www\.tiktok\.com\/v2\/auth\/authorize\/\?client_key=key&scope=user\.info\.basic%2Cvideo\.publish/,
  );
});

test('TikTok: uploads the file and maps privacy', async () => {
  const video = new Uint8Array(1234);
  const calls = fakeFetch({
    'GET /v.mp4': () => new Response(video),
    'POST /v2/post/publish/creator_info/query/': () => ({ data: { privacy_level_options: ['SELF_ONLY', 'PUBLIC_TO_EVERYONE'] }, error: { code: 'ok' } }),
    'POST /v2/post/publish/video/init/': () => ({ data: { publish_id: 'p1', upload_url: 'https://upload.tiktok.test/u' }, error: { code: 'ok' } }),
    'PUT /u': () => new Response(null, { status: 201 }),
  });
  const r = await new TikTokAdapter('key', 'secret').publish('tok', { ...req, privacy: 'private' });
  assert.deepEqual(r, { remoteId: 'p1', status: 'PROCESSING' });
  const init = JSON.parse(calls.find((c) => c.url.includes('/video/init/'))!.body) as {
    post_info: { privacy_level: string; title: string };
    source_info: Record<string, unknown>;
  };
  assert.equal(init.post_info.privacy_level, 'SELF_ONLY');
  assert.equal(init.post_info.title, 'Lions!\n\n#lions');
  assert.deepEqual(init.source_info, { source: 'FILE_UPLOAD', video_size: 1234, chunk_size: 1234, total_chunk_count: 1 });
  assert.equal(calls.find((c) => c.method === 'PUT')!.headers['content-range'], 'bytes 0-1233/1234');
});

test('TikTok: an unaudited app asked to post publicly gets a clear message', async () => {
  fakeFetch({ 'POST /v2/post/publish/creator_info/query/': () => ({ data: { privacy_level_options: ['SELF_ONLY'] }, error: { code: 'ok' } }) });
  await assert.rejects(new TikTokAdapter('k', 's').publish('t', req), /only post privately until TikTok audits it/);
  await assert.rejects(new TikTokAdapter('k', 's').publish('t', { ...req, privacy: 'unlisted' }), /no unlisted posts/);
});

test('TikTok: status maps completion and failure', async () => {
  let state = 'PROCESSING_UPLOAD';
  fakeFetch({
    'POST /v2/post/publish/status/fetch/': () => ({
      data: { status: state, fail_reason: 'duration_check', publicaly_available_post_id: [42] },
      error: { code: 'ok' },
    }),
  });
  const tt = new TikTokAdapter('k', 's');
  assert.equal((await tt.status('t', 'p1')).status, 'PROCESSING');
  state = 'PUBLISH_COMPLETE';
  assert.deepEqual(await tt.status('t', 'p1'), { remoteId: 'p1', url: 'https://www.tiktok.com/video/42', status: 'PUBLISHED' });
  state = 'FAILED';
  await assert.rejects(tt.status('t', 'p1'), /duration_check/);
});

test('TikTok chunking: one chunk up to 64 MB, else 10 MB chunks with the rest in the last', () => {
  assert.deepEqual(tiktokChunks(100), { chunkSize: 100, ranges: [[0, 99]] });
  const MB = 1024 * 1024;
  const big = tiktokChunks(75 * MB);
  assert.equal(big.chunkSize, 10 * MB);
  assert.equal(big.ranges.length, 7);
  assert.deepEqual(big.ranges.at(-1), [60 * MB, 75 * MB - 1]);
  assert.throws(() => tiktokChunks(0), /empty/);
});

test('private hosts are recognised', () => {
  for (const u of [
    'http://localhost:9000/x',
    'http://127.0.0.1/x',
    'http://10.1.2.3/x',
    'http://192.168.1.5/x',
    'http://172.20.0.2/x',
    'http://minio:9000/x',
    'http://[::1]/x',
    'not a url',
  ])
    assert.equal(isPrivateHost(u), true, u);
  for (const u of ['https://cdn.example.com/x', 'https://abc.r2.cloudflarestorage.com/x', 'http://8.8.8.8/x']) assert.equal(isPrivateHost(u), false, u);
});

test('stored app keys decode; unreadable or partial rows fall back to .env', async () => {
  const { decodeAppCredentials } = await import('./index');
  const rows = [
    { provider: 'app:YOUTUBE', secretEnc: JSON.stringify({ clientId: 'yt', clientSecret: 's' }) },
    { provider: 'app:TIKTOK', secretEnc: 'garbage' },
    { provider: 'app:INSTAGRAM', secretEnc: JSON.stringify({ clientId: 'ig' }) },
    { provider: 'openai', secretEnc: JSON.stringify({ clientId: 'x', clientSecret: 'y' }) },
  ];
  const out = decodeAppCredentials(rows, (e) => {
    if (e === 'garbage') throw new Error('bad tag');
    return e;
  });
  assert.deepEqual(out, { YOUTUBE: { clientId: 'yt', clientSecret: 's' } });
});
