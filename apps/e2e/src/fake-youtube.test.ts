import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { googleEndpoints, pkce, YouTubeAdapter } from '@avs/publishing-core';
import { startFakeYouTube } from './fake-youtube';

const CLIENT = { clientId: 'e2e-client', clientSecret: 'e2e-secret' };
const REDIRECT = 'http://localhost:3000/api/v1/social-accounts/youtube/callback';

async function authorize(adapter: YouTubeAdapter, verifierOverride?: string) {
  const { verifier, challenge, state } = pkce();
  const res = await fetch(adapter.authorizeUrl(state, challenge, REDIRECT), { redirect: 'manual' });
  assert.equal(res.status, 302);
  const back = new URL(res.headers.get('location')!);
  assert.equal(back.searchParams.get('state'), state);
  return adapter.exchangeCode(back.searchParams.get('code')!, verifierOverride ?? verifier, REDIRECT);
}

test('the real adapter runs OAuth (PKCE) and an upload against the fake', async (t) => {
  const fake = await startFakeYouTube(CLIENT);
  const media = Buffer.from('not really an mp4, but bytes are bytes');
  const files = createServer((_req, res) => res.end(media));
  await new Promise<void>((r) => files.listen(0, '127.0.0.1', r));
  t.after(async () => {
    await fake.close();
    files.close();
  });
  const adapter = new YouTubeAdapter(CLIENT.clientId, CLIENT.clientSecret, googleEndpoints({ YOUTUBE_FAKE_BASE_URL: fake.url }));

  const tokens = await authorize(adapter);
  assert.equal(tokens.remoteAccountId, 'UC-e2e-fake');
  assert.ok(tokens.refreshToken);

  assert.equal(await adapter.reconcile(tokens.accessToken, 'key-1'), null);
  const videoUrl = `http://127.0.0.1:${(files.address() as AddressInfo).port}/v.mp4`;
  const r = await adapter.publish(tokens.accessToken, { videoUrl, title: 'T', description: '', hashtags: [], privacy: 'private', idempotencyKey: 'key-1' });
  assert.equal(fake.uploads.length, 1);
  assert.equal(fake.uploads[0]!.sha256, createHash('sha256').update(media).digest('hex'));
  assert.deepEqual(fake.uploads[0]!.tags, ['avs-key-1']);
  assert.equal((await adapter.status(tokens.accessToken, r.remoteId)).status, 'PUBLISHED');
  // A retry finds the earlier upload instead of uploading twice.
  assert.equal((await adapter.reconcile(tokens.accessToken, 'key-1'))?.remoteId, r.remoteId);

  const refreshed = await adapter.refresh(tokens.refreshToken!);
  assert.notEqual(refreshed.accessToken, tokens.accessToken);
});

test('the fake rejects a wrong PKCE verifier, a wrong secret and unknown tokens', async (t) => {
  const fake = await startFakeYouTube(CLIENT);
  t.after(() => fake.close());
  const hosts = googleEndpoints({ YOUTUBE_FAKE_BASE_URL: fake.url });
  await assert.rejects(authorize(new YouTubeAdapter(CLIENT.clientId, CLIENT.clientSecret, hosts), 'wrong-verifier'), /400/);
  await assert.rejects(authorize(new YouTubeAdapter(CLIENT.clientId, 'wrong-secret', hosts)), /401/);
  assert.equal((await fetch(`${fake.url}/youtube/v3/channels`, { headers: { authorization: 'Bearer made-up' } })).status, 401);
});
