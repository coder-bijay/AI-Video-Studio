/**
 * Phase 14 — end to end on a running stack: prompt → classify → gate → script → render →
 * exact-revision approval → OAuth connect → publish, plus the invariants on the way.
 *
 * Needs the API, web, content, video and publishing workers running with:
 *   GOOGLE_CLIENT_ID=e2e-client GOOGLE_CLIENT_SECRET=e2e-secret
 *   YOUTUBE_FAKE_BASE_URL=http://127.0.0.1:<E2E_FAKE_YOUTUBE_PORT>
 * and a working FFmpeg for the video worker (FFMPEG_PATH). See docs/runbooks.md → "End-to-end test".
 *
 * Runs with the mock text provider and no search provider, so it uses the fiction path:
 * factual scripts are (correctly) blocked until claims are verified, which is asserted too.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { after, before } from 'node:test';
import { startFakeYouTube, type FakeYouTube } from './fake-youtube';

const API = (process.env.E2E_API_URL ?? 'http://localhost:4000').replace(/\/$/, '') + '/api/v1';
const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
const FAKE_PORT = Number(process.env.E2E_FAKE_YOUTUBE_PORT ?? 4599);
const CLIENT = { clientId: process.env.E2E_GOOGLE_CLIENT_ID ?? 'e2e-client', clientSecret: process.env.E2E_GOOGLE_CLIENT_SECRET ?? 'e2e-secret' };

/* ------------------------------- tiny API client ------------------------------- */

const jar = new Map<string, string>();
type Res = { status: number; body: Record<string, unknown> & { [k: string]: unknown } };

async function call(method: string, path: string, body?: unknown): Promise<Res> {
  const res = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      'x-requested-with': 'avs',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const c of res.headers.getSetCookie()) {
    const [kv] = c.split(';');
    const i = kv!.indexOf('=');
    jar.set(kv!.slice(0, i), kv!.slice(i + 1));
  }
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { text };
  }
  return { status: res.status, body: (Array.isArray(parsed) ? { items: parsed } : parsed) as Res['body'] };
}

const ok = (r: Res, status: number, what: string) => {
  assert.equal(r.status, status, `${what}: expected ${status}, got ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
  return r.body;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, timeoutMs: number, fn: () => Promise<T | undefined>): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(1000);
  }
}

async function job(jobId: unknown, what: string, timeoutMs = 60_000) {
  return until(what, timeoutMs, async () => {
    const j = ok(await call('GET', `/jobs/${String(jobId)}`), 200, `job ${what}`);
    if (j.status === 'FAILED' || j.status === 'CANCELLED') throw new Error(`${what} job ${String(j.status)}: ${JSON.stringify(j.error ?? j).slice(0, 300)}`);
    return j.status === 'COMPLETED' ? j : undefined;
  });
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/* ------------------------------------ flow ------------------------------------ */

let fake: FakeYouTube;
let projectId = '';
let socialAccountId = '';

before(async () => {
  if (!EMAIL || !PASSWORD) throw new Error('Set E2E_EMAIL and E2E_PASSWORD (a local test user)');
  fake = await startFakeYouTube({ port: FAKE_PORT, ...CLIENT });
  ok(await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD }), 200, 'login');
});

after(async () => {
  if (socialAccountId) await call('DELETE', `/social-accounts/${socialAccountId}`);
  if (projectId) await call('DELETE', `/projects/${projectId}`);
  await fake?.close();
});

test('prompt → script → render → approve → publish', async (t) => {
  const project = ok(await call('POST', '/projects', { name: `E2E ${new Date().toISOString()}`, languages: ['en'] }), 201, 'create project');
  projectId = String(project.id);

  await t.test('a factual script is blocked until its claims are verified', async () => {
    const r = ok(
      await call('POST', `/projects/${projectId}/content-items`, { prompt: 'Explain how volcanoes erupt', targetDurationSec: 20 }),
      202,
      'create factual item',
    );
    const itemId = String((r.item as { id: string }).id);
    await job(r.jobId, 'classify factual');
    const item = ok(await call('GET', `/content-items/${itemId}`), 200, 'get factual item');
    assert.equal(item.contentType, 'FACTUAL');
    ok(await call('PATCH', `/content-items/${itemId}`, { safetyChecked: true }), 200, 'mark safety checked');
    const blocked = ok(await call('POST', `/content-items/${itemId}/scripts/generate`, { language: 'en' }), 409, 'generate factual script');
    assert.match(JSON.stringify(blocked), /finalized research report/i);
  });

  const r = ok(
    await call('POST', `/projects/${projectId}/content-items`, { prompt: 'A bedtime story about a brave little turtle', targetDurationSec: 12 }),
    202,
    'create story',
  );
  const itemId = String((r.item as { id: string }).id);
  await job(r.jobId, 'classify story');
  assert.equal(ok(await call('GET', `/content-items/${itemId}`), 200, 'get story').contentType, 'FICTIONAL');

  // Fiction skips sourcing, never the safety/age/rights checks.
  const unsafe = ok(await call('POST', `/content-items/${itemId}/scripts/generate`, { language: 'en' }), 409, 'generate before safety check');
  assert.match(JSON.stringify(unsafe), /safety/i);
  ok(await call('PATCH', `/content-items/${itemId}`, { safetyChecked: true }), 200, 'mark safety checked');
  await job(ok(await call('POST', `/content-items/${itemId}/scripts/generate`, { language: 'en' }), 202, 'generate script').jobId, 'script');

  const withScript = ok(await call('GET', `/content-items/${itemId}`), 200, 'get story with script');
  const version = (withScript.scripts as { versions: { id: string; content: { scenes: unknown[] } }[] }[])[0]!.versions[0]!;
  assert.ok(version.content.scenes.length >= 2);

  const render = ok(await call('POST', `/script-versions/${version.id}/generate-video`, { template: 'kids', captions: true, titleCard: true }), 202, 'render');
  const videoId = String(render.videoId);
  await job(render.jobId, 'render', 240_000);
  const video = ok(await call('GET', `/videos/${videoId}`), 200, 'get video');
  assert.equal(video.renderStatus, 'READY');
  assert.equal(video.revision, 1);
  const checksum = String(video.checksum);

  await t.test('the stored render is exactly the checksummed revision', async () => {
    const { url } = ok(await call('GET', `/videos/${videoId}/download`), 200, 'download url') as { url: string };
    const bytes = Buffer.from(await (await fetch(url)).arrayBuffer());
    assert.equal(bytes.subarray(4, 8).toString(), 'ftyp', 'an MP4');
    assert.equal(sha256(bytes), checksum);
  });

  const publishBody = (socialId: string) => ({
    platform: 'YOUTUBE',
    socialAccountId: socialId,
    title: 'The brave little turtle',
    description: 'An end-to-end test upload.',
    hashtags: ['#e2e'],
    privacy: 'private',
    confirm: true,
  });

  await t.test('publishing needs approval of this exact revision', async () => {
    ok(await call('POST', `/videos/${videoId}/publish`, publishBody('none')), 409, 'publish unapproved');
    ok(await call('POST', `/videos/${videoId}/revisions/2/approve`, {}), 409, 'approve a revision that does not exist');
  });
  const approval = ok(await call('POST', `/videos/${videoId}/revisions/1/approve`, { notes: 'E2E approval' }), 201, 'approve');
  assert.equal(approval.checksum, checksum, 'approval is bound to the rendered checksum');

  await t.test('OAuth connect (PKCE) stores the account without exposing tokens', async () => {
    const { authorizeUrl } = ok(await call('POST', '/social-accounts/youtube/connect'), 201, 'connect') as { authorizeUrl: string };
    assert.ok(authorizeUrl.startsWith(fake.url), 'authorize URL points at the fake');
    const consent = await fetch(authorizeUrl, { redirect: 'manual' });
    assert.equal(consent.status, 302);
    const callback = await call('GET', consent.headers.get('location')!);
    assert.equal(callback.status, 302);
    const accounts = ok(await call('GET', '/social-accounts'), 200, 'list accounts');
    const yt = (accounts.items as { id: string; platform: string; status: string }[]).find((a) => a.platform === 'YOUTUBE' && a.status === 'CONNECTED');
    assert.ok(yt, 'a connected YouTube account');
    socialAccountId = yt.id;
    const raw = JSON.stringify(accounts);
    for (const tok of fake.issuedTokens) assert.ok(!raw.includes(tok), 'no token in the API response');
  });

  ok(await call('POST', `/videos/${videoId}/publish`, { ...publishBody(socialAccountId), confirm: false }), 400, 'publish without confirm');
  const pub = ok(await call('POST', `/videos/${videoId}/publish`, publishBody(socialAccountId)), 202, 'publish');
  const again = ok(await call('POST', `/videos/${videoId}/publish`, publishBody(socialAccountId)), 202, 'publish again');
  assert.equal(again.publishJobId, pub.publishJobId, 'idempotent per destination');
  assert.equal(again.duplicate, true);

  const pj = await until('publish job PUBLISHED', 150_000, async () => {
    const list = ok(await call('GET', `/publish-jobs?videoId=${videoId}`), 200, 'list publish jobs');
    const j = (list.items as { id: string; status: string; lastError: string | null; remoteId: string | null; idempotencyKey: string }[]).find(
      (x) => x.id === pub.publishJobId,
    );
    if (j?.status === 'FAILED') throw new Error(`publish failed: ${j.lastError}`);
    return j?.status === 'PUBLISHED' ? j : undefined;
  });

  await t.test('the platform received exactly the approved bytes, once', () => {
    assert.equal(fake.uploads.length, 1);
    const up = fake.uploads[0]!;
    assert.equal(up.sha256, checksum);
    assert.equal(up.id, pj.remoteId);
    assert.deepEqual(up.tags, [`avs-${pj.idempotencyKey}`]);
    assert.equal(up.privacyStatus, 'private');
    assert.equal(up.title, 'The brave little turtle');
  });

  await t.test('a new render never inherits approval', async () => {
    const edit = ok(
      await call('PATCH', `/videos/${videoId}/scenes`, { scenes: [{ order: 1, onScreenText: 'The brave turtle (edited)' }] }),
      202,
      'edit scenes',
    );
    assert.equal(edit.revision, 2);
    await job(edit.jobId, 'render revision 2', 240_000);
    const v2 = ok(await call('GET', `/videos/${String(edit.videoId)}`), 200, 'get revision 2');
    assert.equal(v2.renderStatus, 'READY');
    assert.notEqual(v2.checksum, checksum);
    assert.deepEqual(v2.approvals, []);
    ok(await call('POST', `/videos/${String(edit.videoId)}/publish`, publishBody(socialAccountId)), 409, 'publish unapproved revision 2');
    assert.equal(fake.uploads.length, 1, 'nothing more was uploaded');
  });
});
