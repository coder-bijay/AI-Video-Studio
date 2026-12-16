#!/usr/bin/env node
/**
 * E2E-04 recovery checks (QA audit). Needs a local stack started by the caller, who switches the
 * services between phases (this script only drives the API and waits):
 *
 *   phase=ai-down   content worker running with an unreachable AI provider → the script job must fail
 *                   cleanly, the item must stay usable, nothing half-written.
 *   phase=ai-up     content worker back to normal → retry the same item → script, media, render work.
 *   phase=render    start a render and print its id; the caller kills the video worker mid-render,
 *                   restarts it, then runs phase=render-check with QA_VIDEO_ID.
 *
 *   QA_EMAIL_A=… QA_PASSWORD_A=… QA_PHASE=ai-down node infrastructure/scripts/qa-audit/recovery.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT, Session, inspectVideo, download, until, waitJob } from './lib.mjs';

const s = new Session('A');
await s.login(process.env.QA_EMAIL_A, process.env.QA_PASSWORD_A);
const state = join(OUT, 'recovery-state.json');
const load = () => JSON.parse(readFileSync(state, 'utf8'));
const save = (x) => writeFileSync(state, JSON.stringify(x, null, 2));
const phase = process.env.QA_PHASE;
const log = (...a) => console.log(phase, ...a);

if (phase === 'ai-down') {
  const p = await s.post('/projects', {
    name: `QA recovery ${Date.now()}`,
    category: 'FICTION_STORYTELLING',
  });
  const item = await s.post(`/projects/${p.id}/content-items`, {
    title: 'Recovery story',
    prompt: 'A short story about a brave snail who climbs a garden wall',
    mode: 'IDEA',
  });
  // With the AI down, understanding the idea must fail cleanly (no half-made item, a clear error).
  const c = await s.post(`/projects/${p.id}/conversations`, { title: 'Recovery' });
  const m = await s.post(`/conversations/${c.id}/messages`, {
    content: 'A short story about a brave snail who climbs a garden wall',
  });
  const uj = await waitJob(s, m.job.id, 'understand', 600_000);
  const conv = await s.get(`/conversations/${c.id}`);
  const last = conv.messages.at(-1);
  const after = await s.get(`/content-items/${item.id}`);
  log(
    JSON.stringify({
      understandJob: uj.status,
      error: uj.error,
      lastMessage: {
        role: last.role,
        status: last.status,
        content: String(last.content ?? '').slice(0, 160),
      },
      itemStatus: after.status,
      contentType: after.contentType,
    }),
  );
  save({
    projectId: p.id,
    itemId: item.id,
    conversationId: c.id,
    failedMessage: m.message?.id ?? m.id,
    failedJob: uj.id,
  });
} else if (phase === 'ai-up') {
  const { itemId, conversationId, failedMessage } = load();
  // Retry the failed message (the chat's Retry button), then go on with the item.
  const rr = await s.raw(
    'POST',
    `/conversations/${conversationId}/messages/${failedMessage}/retry`,
    {},
  );
  const rj = rr.json?.job?.id
    ? await waitJob(s, rr.json.job.id, 'understand retry', 300_000)
    : null;
  await s.post(`/content-items/${itemId}/classify`);
  await until(
    async () => (await s.get(`/content-items/${itemId}`)).contentType,
    'classify',
    120_000,
  );
  const g = await s.post(`/content-items/${itemId}/scripts/generate`, {});
  const j = await waitJob(s, (g.job ?? g).id, 'script', 600_000);
  log(JSON.stringify({ retryHttp: rr.status, retryJob: rj?.status ?? rr.text.slice(0, 160) }));
  const { scripts } = await s.get(`/content-items/${itemId}/scripts`);
  const version = scripts[0]?.latest;
  const voices = await s.get('/voices');
  const m = await s.post(`/script-versions/${version.id}/media/generate`, {
    voiceId: (voices.items ?? voices.voices ?? voices)[0].id,
  });
  const mj = await waitJob(s, (m.job ?? m).id, 'media', 600_000);
  log(
    JSON.stringify({
      retryScript: j.status,
      versions: scripts.length,
      version: version?.version,
      media: mj.status,
    }),
  );
  save({ ...load(), versionId: version.id });
} else if (phase === 'render') {
  const { versionId } = load();
  const r = await s.post(`/script-versions/${versionId}/videos`, { output: 'portrait-1080' });
  const id = r.video?.id ?? r.id;
  await until(
    async () => (await s.get(`/videos/${id}`)).status === 'RENDERING',
    'rendering',
    600_000,
    500,
  );
  log(JSON.stringify({ videoId: id, jobId: r.job?.id }));
  save({ ...load(), videoId: id, renderJob: r.job?.id });
} else if (phase === 'render-check') {
  const { videoId, renderJob } = load();
  const v = await until(
    async () => {
      const x = await s.get(`/videos/${videoId}`);
      return ['READY', 'FAILED'].includes(x.status) ? x : null;
    },
    'render after restart',
    900_000,
    3000,
  );
  const j = await s.get(`/jobs/${renderJob}`);
  let probe = null;
  if (v.status === 'READY') {
    const f = await download(v.videoUrl, 'recovery.mp4');
    const i = inspectVideo(f);
    probe = `${i.width}x${i.height} ${i.duration}s ${i.vcodec}/${i.acodec} black=${i.black.length} decodeErrors=${i.decodeErrors} validation=${v.validation?.passed}`;
  }
  log(
    JSON.stringify({ video: v.status, error: v.error, job: j.status, attempts: j.attempts, probe }),
  );
}
process.exit(0);
