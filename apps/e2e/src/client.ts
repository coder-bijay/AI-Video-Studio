/** Phase 14 — tiny cookie-jar API client shared by the live end-to-end tests. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const API = (process.env.E2E_API_URL ?? 'http://localhost:4000').replace(/\/$/, '') + '/api/v1';
export const EMAIL = process.env.E2E_EMAIL;
export const PASSWORD = process.env.E2E_PASSWORD;
export const FAKE_PORT = Number(process.env.E2E_FAKE_YOUTUBE_PORT ?? 4599);
export const CLIENT = { clientId: process.env.E2E_GOOGLE_CLIENT_ID ?? 'e2e-client', clientSecret: process.env.E2E_GOOGLE_CLIENT_SECRET ?? 'e2e-secret' };

/* ------------------------------- tiny API client ------------------------------- */

const jar = new Map<string, string>();
export type Res = { status: number; body: Record<string, unknown> & { [k: string]: unknown } };

export async function call(method: string, path: string, body?: unknown): Promise<Res> {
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

export const ok = (r: Res, status: number, what: string) => {
  assert.equal(r.status, status, `${what}: expected ${status}, got ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
  return r.body;
};
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(what: string, timeoutMs: number, fn: () => Promise<T | undefined>): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v !== undefined) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(1000);
  }
}

export async function job(jobId: unknown, what: string, timeoutMs = 60_000) {
  return until(what, timeoutMs, async () => {
    const j = ok(await call('GET', `/jobs/${String(jobId)}`), 200, `job ${what}`);
    if (j.status === 'FAILED' || j.status === 'CANCELLED') throw new Error(`${what} job ${String(j.status)}: ${JSON.stringify(j.error ?? j).slice(0, 300)}`);
    return j.status === 'COMPLETED' ? j : undefined;
  });
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Logs in as the local test user (E2E_EMAIL / E2E_PASSWORD). */
export async function login() {
  if (!EMAIL || !PASSWORD) throw new Error('Set E2E_EMAIL and E2E_PASSWORD (a local test user)');
  ok(await call('POST', '/auth/login', { email: EMAIL, password: PASSWORD }), 200, 'login');
}
