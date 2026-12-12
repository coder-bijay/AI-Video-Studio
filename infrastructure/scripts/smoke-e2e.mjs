#!/usr/bin/env node
/**
 * End-to-end smoke test against a running stack (P14-QA-04):
 *   prompt → research → verification → script → voice/images → render → approval → publish.
 *
 *   SMOKE_BASE_URL=http://localhost:4000 SMOKE_EMAIL=owner@example.com SMOKE_PASSWORD=... \
 *     node infrastructure/scripts/smoke-e2e.mjs
 *
 * Needs the API and all four workers. It publishes only to a *mock* social account, so run it where
 * SOCIAL_PROVIDER_MODE=mock (local, staging). In production run it with SMOKE_SKIP_PUBLISH=1: it then
 * stops after approval and checks that publishing is allowed. It creates one project named
 * "Smoke test <timestamp>"; archive it afterwards if you like. Exits non-zero on the first failure.
 * A last stage checks autopilot (script → media → render with no clicks, stopping at review); skip
 * it with SMOKE_SKIP_AUTOPILOT=1 when the API runs with AUTOPILOT_INTERVAL_SEC=0.
 */
import { randomUUID } from 'node:crypto';

const BASE = (process.env.SMOKE_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '') + '/api/v1';
const EMAIL = process.env.SMOKE_EMAIL;
const PASSWORD = process.env.SMOKE_PASSWORD;
const SKIP_PUBLISH = process.env.SMOKE_SKIP_PUBLISH === '1';
const TIMEOUT_MS = Number(process.env.SMOKE_STEP_TIMEOUT_SEC ?? 300) * 1000;
if (!EMAIL || !PASSWORD) {
  console.error('Set SMOKE_EMAIL and SMOKE_PASSWORD');
  process.exit(2);
}

const cookies = new Map();
let csrf = '';
const started = Date.now();

function remember(res) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    cookies.set(pair.slice(0, i), pair.slice(i + 1));
  }
}

async function call(method, path, body) {
  const headers = { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = csrf;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  remember(res);
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}
const get = (p) => call('GET', p);
const post = (p, b = {}) => call('POST', p, b);

async function until(label, fn) {
  const end = Date.now() + TIMEOUT_MS;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

async function job(label, id) {
  const j = await until(label, async () => {
    const j = await get(`/jobs/${id}`);
    return ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(j.status) ? j : null;
  });
  if (j.status !== 'SUCCEEDED') throw new Error(`${label} job ${j.status}: ${j.error ?? ''}`);
  return j;
}

const steps = [];
async function step(name, fn) {
  const t = Date.now();
  process.stdout.write(`• ${name} … `);
  const out = await fn();
  const ms = Date.now() - t;
  steps.push({ name, ms });
  process.stdout.write(`ok (${(ms / 1000).toFixed(1)}s)\n`);
  return out;
}

const ctx = {};
const DEBUG = process.env.SMOKE_DEBUG === '1';
const show = (label, v) => DEBUG && console.log(`  ${label}:`, JSON.stringify(v).slice(0, 1500));
const expectRefused = async (label, fn) => {
  try {
    await fn();
  } catch (err) {
    if (/→ (409|422) /.test(String(err))) return;
    throw err;
  }
  throw new Error(`${label} was allowed but should have been refused`);
};

/** Prompt → understanding → content item. Returns the item id and the understood content type. */
async function itemFromPrompt(prompt) {
  const c = await post(`/projects/${ctx.projectId}/conversations`, { title: 'Smoke' });
  const m = await post(`/conversations/${c.id}/messages`, { content: prompt, durationSec: 30 });
  await job('understanding', m.job.id);
  const conv = await get(`/conversations/${c.id}`);
  const reply = conv.messages.find((x) => x.role === 'ASSISTANT' && x.intent);
  if (!reply) throw new Error('no understanding reply');
  const item = await post(`/conversations/${c.id}/messages/${reply.id}/content-item`);
  show('item', item);
  return { id: item.id, contentType: reply.intent.contentType };
}

try {
  await step('health', async () => {
    const h = await get('/health/ready');
    if (h.status !== 'ok') throw new Error(JSON.stringify(h));
  });
  await step('sign in', async () => {
    csrf = (await get('/auth/csrf')).csrfToken;
    await post('/auth/login', { email: EMAIL, password: PASSWORD });
    csrf = (await get('/auth/csrf')).csrfToken;
    await get('/auth/me');
  });
  await step('create project', async () => {
    const p = await post('/projects', {
      name: `Smoke test ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      category: 'SCIENCE_TECHNOLOGY',
    });
    ctx.projectId = p.id;
  });

  // ── Factual path: research and verification are mandatory before any script. ──
  const factual = await step('factual prompt → understanding', () =>
    itemFromPrompt('Make a 30 second explainer on why the sky is blue, for curious teenagers.'),
  );
  if (factual.contentType !== 'FACTUAL')
    throw new Error(`expected FACTUAL, got ${factual.contentType}`);
  // Fact-checking is optional per video and off by default; this path tests it switched on.
  await call('PATCH', `/content-items/${factual.id}`, { factCheck: true });
  await step('gate blocks a script before research', () =>
    expectRefused('script before research', () =>
      post(`/content-items/${factual.id}/scripts/generate`, {}),
    ),
  );
  const report = await step('research', async () => {
    const r = await post(`/content-items/${factual.id}/research`, {});
    await job('research', r.job.id);
    return get(`/research-reports/${r.report.id}`);
  });
  show('report summary', report.summary);

  if (report.summary?.meetsPlan) {
    await step('verify claims', async () => {
      const v = await post(`/research-reports/${report.id}/verify`);
      show('verify', v);
      if (v.job?.id) await job('verification', v.job.id);
      const claims = await until('claims', async () => {
        const { claims } = await get(`/research-reports/${report.id}/claims`);
        return claims.length ? claims : null;
      });
      // Only VERIFIED and NOT_APPLICABLE claims may be asserted; remove the rest.
      for (const c of claims) {
        if (c.removed || c.status === 'VERIFIED' || c.status === 'NOT_APPLICABLE') continue;
        await post(`/claims/${c.id}/review`, {
          decision: 'REMOVE',
          rationale: 'Smoke test: decision based on the evidence status.',
        });
      }
      await post(`/research-reports/${report.id}/finalize`);
      const gate = await get(`/content-items/${factual.id}/verification-gate`);
      if (!gate.allowed) throw new Error(`gate still closed: ${JSON.stringify(gate.issues)}`);
    });
    ctx.itemId = factual.id;
  } else {
    // No usable sources (offline sandbox, search outage): the gate must stay closed.
    await step('gate stays closed without enough sources', async () => {
      const gate = await get(`/content-items/${factual.id}/verification-gate`);
      if (gate.allowed) throw new Error('gate opened without verified research');
      await expectRefused('script without verification', () =>
        post(`/content-items/${factual.id}/scripts/generate`, {}),
      );
    });
    console.log(
      `  (research found ${report.summary?.usable ?? 0} usable sources — search unreachable? ` +
        'continuing with the fictional path, which needs no verification)',
    );
    const story = await step('fictional prompt → understanding', () =>
      itemFromPrompt(
        'Write a 30 second bedtime story about a shy fox who learns to share berries.',
      ),
    );
    if (story.contentType !== 'FICTIONAL')
      throw new Error(`expected FICTIONAL, got ${story.contentType}`);
    ctx.itemId = story.id;
  }

  // ── Script → media → render ──
  await step('script', async () => {
    const r = await post(`/content-items/${ctx.itemId}/scripts/generate`, {});
    show('generate', r);
    await job('script', (r.job ?? r).id);
    const scripts = await get(`/content-items/${ctx.itemId}/scripts`);
    const latest = scripts.scripts[0]?.latest;
    if (!latest) throw new Error('no script version');
    ctx.versionId = latest.id;
  });
  await step('voice, images and subtitles', async () => {
    const voices = await get('/voices');
    show('voices', voices);
    const voiceId = (voices.items ?? voices.voices ?? voices)[0].id;
    const r = await post(`/script-versions/${ctx.versionId}/media/generate`, { voiceId });
    show('media', r);
    await job('media', (r.job ?? r).id);
  });
  await step('render', async () => {
    const r = await post(`/script-versions/${ctx.versionId}/videos`, { output: 'portrait-720' });
    show('render', r);
    ctx.videoId = r.video?.id ?? r.id;
    if (r.job?.id) await job('render', r.job.id);
    const v = await until('render', async () => {
      const v = await get(`/videos/${ctx.videoId}`);
      if (v.status === 'FAILED') throw new Error(`render failed: ${v.error ?? ''}`);
      return v.status === 'READY' ? v : null;
    });
    show('video', v);
    ctx.revision = v.revision;
    ctx.checksum = v.checksum;
  });

  // ── Approval of the exact revision ──
  await step('publishing refused before approval', async () => {
    const p = await get(`/videos/${ctx.videoId}/revisions/${ctx.revision}/publishability`);
    show('publishability', p);
    if (p.publishable) throw new Error('publishable before approval');
  });
  await step('approve exact revision', async () => {
    await expectRefused('approval with a wrong checksum', () =>
      post(`/videos/${ctx.videoId}/revisions/${ctx.revision}/approve`, {
        checksum: 'f'.repeat(64),
      }),
    );
    await post(`/videos/${ctx.videoId}/revisions/${ctx.revision}/approve`, {
      checksum: ctx.checksum,
      comment: 'Smoke test approval',
    });
    const p = await get(`/videos/${ctx.videoId}/revisions/${ctx.revision}/publishability`);
    if (!p.publishable) throw new Error(`not publishable after approval: ${JSON.stringify(p)}`);
  });

  // ── Publish (mock account only) ──
  if (SKIP_PUBLISH) {
    console.log('  (SMOKE_SKIP_PUBLISH=1: stopping before publishing)');
  } else {
    await step("connect a mock YouTube account as the project's channel", async () => {
      const { authorizeUrl } = await post(
        `/projects/${ctx.projectId}/social-accounts/youtube/connect`,
      );
      const state = new URL(authorizeUrl).searchParams.get('state');
      const a = await post('/social-accounts/YOUTUBE/callback', { code: 'mock-smoke', state });
      show('account', a);
      if (a.projectId !== ctx.projectId) throw new Error('account not connected to the project');
      ctx.accountId = a.id;
    });
    await step('publish and wait for the platform', async () => {
      const body = {
        revision: ctx.revision,
        checksum: ctx.checksum,
        confirm: true,
        idempotencyKey: randomUUID(),
        destinations: [
          {
            socialAccountId: ctx.accountId,
            title: 'Smoke test',
            caption: 'Smoke test',
            privacy: 'private',
          },
        ],
      };
      const r = await post(`/videos/${ctx.videoId}/publish`, body);
      show('publish', r);
      const jobId = r.jobs[0].id;
      // A repeated request (double click, network retry) must not post twice.
      const again = await post(`/videos/${ctx.videoId}/publish`, body);
      if (!again.replayed || again.jobs[0].id !== jobId)
        throw new Error('repeat publish was not idempotent');
      const j = await until('publish', async () => {
        const j = await get(`/publish-jobs/${jobId}`);
        return ['PUBLISHED', 'FAILED', 'CANCELLED'].includes(j.status) ? j : null;
      });
      if (j.status !== 'PUBLISHED') throw new Error(`publish ${j.status}: ${j.error ?? ''}`);
      ctx.postUrl = j.remoteUrl;
    });
  }

  if (process.env.SMOKE_SKIP_AUTOPILOT !== '1') {
    // Phase 15: asked for the whole video, autopilot takes script → media → render on its own
    // (API sweep every AUTOPILOT_INTERVAL_SEC) and stops at review without approving anything.
    const auto = await step('autopilot prompt → understanding', () =>
      itemFromPrompt(
        'A 20 second bedtime story about a sleepy owl who counts the stars. Make the final video automatically.',
      ),
    );
    await step('autopilot reaches review on its own', async () => {
      const item = await get(`/content-items/${auto.id}`);
      if (!item.brief.autopilot) throw new Error('autopilot was not turned on from the prompt');
      if (auto.contentType !== 'FICTIONAL') {
        console.log(
          `\n  (understood as ${String(auto.contentType)}; autopilot waits for verification)`,
        );
        const s = await get(`/content-items/${auto.id}/autopilot`);
        if (s.stage !== 'WAITING') throw new Error(`expected WAITING, got ${s.stage}`);
        return;
      }
      const s = await until('autopilot review', async () => {
        const s = await get(`/content-items/${auto.id}/autopilot`);
        if (s.stage === 'FAILED') throw new Error(s.message);
        return s.stage === 'REVIEW' ? s : null;
      });
      show('autopilot', s);
      const items = await get(`/content-items/${auto.id}/videos`);
      if (!items?.[0] || items[0].status !== 'READY') throw new Error('no ready video');
      if (items[0].review.state !== 'PENDING') throw new Error('autopilot must not approve');
    });
  }

  const total = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `\nSMOKE PASSED in ${total}s — item ${ctx.itemId}, video ${ctx.videoId} r${ctx.revision}` +
      (ctx.postUrl ? `, post ${ctx.postUrl}` : ''),
  );
} catch (err) {
  process.stdout.write('FAILED\n');
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
