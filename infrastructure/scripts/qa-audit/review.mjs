// Independent QA review checks (local stack only): re-tests the audit's riskiest PASS claims by
// different routes. Usage: QA_EMAIL_A=… QA_PASSWORD_A=… VIDEO_WORKER_PID=… node review.mjs
import { Session, waitJob, until, sleep, assert, download, inspectVideo, BASE } from './lib.mjs';

const a = new Session('A');
await a.login(process.env.QA_EMAIL_A, process.env.QA_PASSWORD_A);
const pid = Number(process.env.VIDEO_WORKER_PID);
const out = [];
let readyId = null;
const log = (id, status, evidence) => {
  out.push({ id, status, evidence });
  console.log(`${id}\t${status}\t${evidence}`);
};
const stamp = new Date().toISOString().slice(0, 16);

const p = await a.post('/projects', {
  name: `QA review ${stamp}`,
  category: 'CHILDRENS_EDUCATION',
});
const it = await a.post(`/projects/${p.id}/content-items`, {
  title: 'Review render item',
  mode: 'EXACT_BRIEF',
  brief: {
    script: 'Scene one. Parrots are colourful birds.\n\nScene two. They live in warm forests.',
    cta: 'Thanks for watching',
  },
});
const g = await a.post(`/content-items/${it.id}/scripts/generate`, {});
assert((await waitJob(a, (g.job ?? g).id, 'script')).status === 'SUCCEEDED', 'script');
const { scripts } = await a.get(`/content-items/${it.id}/scripts`);
const ver = scripts[0].latest;
const voices = await a.get('/voices');
const m = await a.post(`/script-versions/${ver.id}/media/generate`, {
  voiceId: (voices.items ?? voices.voices ?? voices)[0].id,
});
assert((await waitJob(a, (m.job ?? m).id, 'media', 600_000)).status === 'SUCCEEDED', 'media');
const waitVideo = (id) =>
  until(
    async () => {
      const v = await a.get(`/videos/${id}`);
      return ['READY', 'FAILED'].includes(v.status) ? v : null;
    },
    `video ${id}`,
    900_000,
    2000,
  );

// R-01: cancel a render while it is still QUEUED (the worker is paused), then render again.
if (pid) {
  process.kill(pid, 'SIGSTOP');
  try {
    const r = await a.post(`/script-versions/${ver.id}/videos`, { output: 'portrait-480' });
    const c = await a.raw('POST', `/jobs/${r.job.id}/cancel`, {});
    const again = await a.raw('POST', `/script-versions/${ver.id}/videos`, {
      output: 'portrait-480',
    });
    log(
      'R-01a',
      again.status === 202 || again.status === 201 ? 'PASS' : 'FAIL',
      `cancel queued render → ${c.status}; new render while the cancelled one waits in the queue → ${again.status} ${again.json?.code ?? ''}`,
    );
    process.kill(pid, 'SIGCONT');
    const v1 = await waitVideo(r.video.id);
    const j1 = await a.get(`/jobs/${r.job.id}`);
    log(
      'R-01b',
      v1.status === 'FAILED' && j1.status === 'CANCELLED' ? 'PASS' : 'FAIL',
      `cancelled render once the worker resumed: job ${j1.status}, video ${v1.status} (${v1.error ?? ''})`,
    );
    if (again.json?.video?.id) {
      const v2 = await waitVideo(again.json.video.id);
      if (v2.status === 'READY') readyId = v2.id;
      log(
        'R-01c',
        v2.status === 'READY' ? 'PASS' : 'FAIL',
        `render queued after the cancel: ${v2.status}`,
      );
    }
  } finally {
    try {
      process.kill(pid, 'SIGCONT');
    } catch {}
  }
}

// R-02: signed file links: expiry window, tampering, wrong method.
{
  if (!readyId) {
    const r = await a.post(`/script-versions/${ver.id}/videos`, { output: 'portrait-480' });
    const v = await waitVideo(r.video.id);
    if (v.status === 'READY') readyId = v.id;
  }
  const ready = readyId ? { id: readyId } : null;
  if (!ready) log('R-02', 'NOT TESTED', 'no READY video');
  else {
    const v = await a.get(`/videos/${ready.id}`);
    const token = v.videoUrl.split('/files/')[1];
    const [body, sig] = token.split('.');
    const link = JSON.parse(Buffer.from(body, 'base64url').toString());
    const ttl = link.e - Math.floor(Date.now() / 1000);
    const ok = await fetch(v.videoUrl, { method: 'HEAD' });
    const longer = Buffer.from(JSON.stringify({ ...link, e: link.e + 86400 })).toString(
      'base64url',
    );
    const tampered = await fetch(v.videoUrl.replace(body, longer));
    const put = await fetch(v.videoUrl, { method: 'PUT', body: 'x' });
    const range = await fetch(v.videoUrl, { headers: { Range: 'bytes=0-99' } });
    log(
      'R-02',
      ok.status === 200 && tampered.status === 403 && put.status === 403 && range.status === 206
        ? 'PASS'
        : 'FAIL',
      `link valid ${ttl}s; HEAD ${ok.status}; expiry pushed by a day → ${tampered.status}; PUT with a GET link → ${put.status}; Range → ${range.status}; sig ${sig.length} chars`,
    );
    const file = await download(v.videoUrl, 'review.mp4');
    const info = inspectVideo(file);
    log(
      'R-03',
      info.vcodec === 'h264' && info.acodec && Math.abs(info.audioDuration - info.duration) < 0.5
        ? 'PASS'
        : 'FAIL',
      `independent re-probe: ${info.width}x${info.height} ${info.duration}s, audio ${info.audioDuration}s, max ${info.maxVolumeDb} dB, silences ${JSON.stringify(info.silences ?? info.silence ?? []).slice(0, 120)}`,
    );
  }
}

// R-04: refresh-token replay revokes the session (re-checked with a fresh session).
{
  const s = new Session('R');
  await s.login(process.env.QA_EMAIL_A, process.env.QA_PASSWORD_A);
  const old = s.cookies.get('uvs_rt');
  const r1 = await s.raw('POST', '/auth/refresh', {});
  await sleep(11_000);
  const thief = new Session('T');
  thief.cookies.set('uvs_rt', old);
  thief.csrf = s.csrf;
  thief.cookies.set('uvs_csrf', s.cookies.get('uvs_csrf') ?? '');
  const r2 = await thief.raw('POST', '/auth/refresh', {}, { 'x-csrf-token': s.csrf });
  const r3 = await s.raw('POST', '/auth/refresh', {});
  log(
    'R-04',
    r1.status < 300 && r2.status === 401 && r3.status === 401 ? 'PASS' : 'FAIL',
    `rotate ${r1.status}; replay old token after 11 s ${r2.status}; real owner afterwards ${r3.status}`,
  );
}

console.log(JSON.stringify(out));
