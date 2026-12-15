// Shared helpers for the QA audit scripts (local stack only; never point them at production).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const BASE = (process.env.UVS_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, '');
export const OUT = process.env.QA_OUT ?? '/tmp/qa';
mkdirSync(join(OUT, 'media'), { recursive: true });

/** One signed-in browser-like session: its own cookie jar and CSRF token. */
export class Session {
  constructor(name = 'anon') {
    this.name = name;
    this.cookies = new Map();
    this.csrf = '';
  }
  async raw(method, path, body, extraHeaders = {}) {
    const headers = { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD' && this.csrf) headers['x-csrf-token'] = this.csrf;
    Object.assign(headers, extraHeaders);
    const t0 = performance.now();
    const res = await fetch(path.startsWith('http') ? path : BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      redirect: 'manual',
    });
    const ms = performance.now() - t0;
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [p] = c.split(';');
      const i = p.indexOf('=');
      const v = p.slice(i + 1);
      if (v === '' || /max-age=0|expires=thu, 01 jan 1970/i.test(c))
        this.cookies.delete(p.slice(0, i));
      else this.cookies.set(p.slice(0, i), v);
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    return { status: res.status, json, text, ms, headers: res.headers };
  }
  async call(method, path, body) {
    const r = await this.raw(method, path, body);
    if (r.status >= 400) throw new Error(`${method} ${path} → ${r.status} ${r.text.slice(0, 300)}`);
    return r.json ?? r.text;
  }
  get(p) {
    return this.call('GET', p);
  }
  post(p, b = {}) {
    return this.call('POST', p, b);
  }
  patch(p, b) {
    return this.call('PATCH', p, b);
  }
  async refreshCsrf() {
    this.csrf = (await this.get('/auth/csrf')).csrfToken;
  }
  async login(email, password) {
    await this.refreshCsrf();
    let r = await this.raw('POST', '/auth/login', { email, password });
    // Login is rate-limited per IP (10 a minute): wait for the window instead of failing.
    for (let i = 0; r.status === 429 && i < 3; i++) {
      await sleep(61_000);
      r = await this.raw('POST', '/auth/login', { email, password });
    }
    if (r.status >= 400) throw new Error(`login ${email} → ${r.status} ${r.text}`);
    await this.refreshCsrf();
    return r;
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(fn, what, ms = 300_000, every = 1500) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout: ${what}`);
    await sleep(every);
  }
}

export async function waitJob(s, id, label = 'job', ms = 300_000) {
  return until(
    async () => {
      const j = await s.get(`/jobs/${id}`);
      return ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(j.status) ? j : null;
    },
    label,
    ms,
  );
}

/** Results ledger: every check gets PASS / FAIL / BLOCKED / NOT_IMPLEMENTED / PARTIAL + evidence. */
export const results = [];
export function record(id, area, title, status, evidence = '') {
  results.push({ id, area, title, status, evidence: String(evidence).slice(0, 1500) });
  const tag =
    { PASS: '✓', FAIL: '✗', BLOCKED: '■', NOT_IMPLEMENTED: '∅', PARTIAL: '◐' }[status] ?? '?';
  console.log(
    `${tag} ${status.padEnd(15)} ${id} ${title}${evidence ? ` — ${String(evidence).slice(0, 200)}` : ''}`,
  );
}
export async function check(id, area, title, fn) {
  try {
    const out = await fn();
    if (out && typeof out === 'object' && out.status)
      record(id, area, title, out.status, out.evidence);
    else record(id, area, title, 'PASS', out ?? '');
  } catch (err) {
    record(id, area, title, 'FAIL', err?.stack?.split('\n').slice(0, 3).join(' | ') ?? String(err));
  }
}
export function saveResults(name) {
  const file = join(OUT, `${name}-results.json`);
  writeFileSync(file, JSON.stringify(results, null, 2));
  const by = {};
  for (const r of results) by[r.status] = (by[r.status] ?? 0) + 1;
  console.log(`\n${name}: ${JSON.stringify(by)} → ${file}`);
}
export const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

/** Download a URL to OUT/media and return the path. */
export async function download(url, name) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const file = join(OUT, 'media', name);
  writeFileSync(file, buf);
  return file;
}

/** ffprobe + blackdetect + volumedetect + full decode of a rendered file. */
export function inspectVideo(file) {
  const probe = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_format',
      '-show_streams',
      '-of',
      'json',
      file,
    ]).toString(),
  );
  const v = probe.streams.find((s) => s.codec_type === 'video');
  const a = probe.streams.find((s) => s.codec_type === 'audio');
  const [n, d] = (v?.avg_frame_rate ?? '0/1').split('/').map(Number);
  // FFmpeg writes the filters' reports to stderr.
  let log = '';
  try {
    log = execFileSync(
      'bash',
      [
        '-c',
        `ffmpeg -hide_banner -nostats -i "${file}" -vf blackdetect=d=0.5:pix_th=0.08 -af volumedetect,silencedetect=n=-50dB:d=2 -f null - 2>&1`,
      ],
      { maxBuffer: 64 * 1024 * 1024 },
    ).toString();
  } catch (e) {
    log = String(e.stdout ?? e);
  }
  const black = [
    ...log.matchAll(/black_start:([\d.]+) black_end:([\d.]+) black_duration:([\d.]+)/g),
  ].map((m) => ({
    start: +m[1],
    end: +m[2],
    dur: +m[3],
  }));
  const silence = [
    ...log.matchAll(
      /silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g,
    ),
  ].map((m) => ({
    start: +m[1],
    end: +m[2],
    dur: +m[3],
  }));
  const maxVol = Number(log.match(/max_volume: (-?[\d.]+) dB/)?.[1] ?? NaN);
  const meanVol = Number(log.match(/mean_volume: (-?[\d.]+) dB/)?.[1] ?? NaN);
  const decodeErrors = (log.match(/error while decoding|corrupt|Invalid data/gi) ?? []).length;
  return {
    file,
    container: probe.format.format_name,
    duration: Number(probe.format.duration),
    sizeBytes: Number(probe.format.size),
    vcodec: v?.codec_name,
    width: v?.width,
    height: v?.height,
    fps: d ? n / d : 0,
    pixFmt: v?.pix_fmt,
    acodec: a?.codec_name,
    audioChannels: a?.channels,
    audioDuration: a ? Number(a.duration) : 0,
    black,
    silence,
    maxVolumeDb: maxVol,
    meanVolumeDb: meanVol,
    decodeErrors,
  };
}

/** Average RGB of one frame at time t (for "is my uploaded image really in the video"). */
export function frameRgb(file, t) {
  const buf = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-ss',
      String(t),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      'scale=16:16',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ],
    {
      maxBuffer: 1 << 20,
    },
  );
  let r = 0,
    g = 0,
    b = 0;
  const px = buf.length / 3;
  for (let i = 0; i < buf.length; i += 3) {
    r += buf[i];
    g += buf[i + 1];
    b += buf[i + 2];
  }
  return [r / px, g / px, b / px].map(Math.round);
}

/** Make an original test image / clip / tone with FFmpeg (synthetic, no third-party media). */
export function makeImage(file, color, size = '1280x720', label = '') {
  const draw = label
    ? `,drawtext=text='${label}':fontsize=96:fontcolor=white:x=(w-tw)/2:y=(h-th)/2`
    : '';
  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=${size}:d=1`,
    '-frames:v',
    '1',
    '-vf',
    `format=rgb24${draw}`,
    file,
  ]);
  return file;
}
export function makeClip(file, color, seconds = 4, size = '1280x720') {
  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=${size}:d=${seconds}:r=30`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    file,
  ]);
  return file;
}
/** A reference clip with hard cuts every `cut` seconds (alternating colours) for rhythm analysis. */
export function makeCutClip(file, cut = 1, cuts = 6) {
  const colors = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'white', 'cyan'];
  const inputs = [];
  for (let i = 0; i < cuts; i++)
    inputs.push(
      '-f',
      'lavfi',
      '-i',
      `color=c=${colors[i % colors.length]}:s=720x1280:d=${cut}:r=30`,
    );
  const concat =
    Array.from({ length: cuts }, (_, i) => `[${i}:v]`).join('') + `concat=n=${cuts}:v=1:a=0[v]`;
  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    ...inputs,
    '-filter_complex',
    concat,
    '-map',
    '[v]',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    file,
  ]);
  return file;
}
export function makeTone(file, seconds = 5) {
  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=330:duration=${seconds}`,
    file,
  ]);
  return file;
}

/** Upload a local file through the signed-upload flow; returns the confirmed asset (or the error). */
export async function upload(s, file, mimeType, extra = {}) {
  const { readFileSync, statSync } = await import('node:fs');
  const { basename } = await import('node:path');
  const bytes = readFileSync(file);
  const init = await s.post('/assets/upload-url', {
    filename: basename(file),
    mimeType,
    sizeBytes: statSync(file).size,
    license: 'Original test media made by the QA audit',
    ...extra,
  });
  const put = await fetch(init.upload.url, {
    method: 'PUT',
    headers: init.upload.headers,
    body: bytes,
  });
  if (!put.ok) throw new Error(`upload PUT ${put.status} ${await put.text()}`);
  const confirm = await s.raw('POST', '/assets/confirm', { assetId: init.asset.id });
  return { init, confirm };
}
