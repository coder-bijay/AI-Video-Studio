// Dev-only API client for the scenario scripts. Never point it at production: they seed rows with SQL.
import { execSync } from 'node:child_process';
export const BASE = process.env.UVS_API_URL ?? 'http://localhost:4000/api/v1';
const cookies = new Map();
let csrf = '';
export async function raw(method, path, body) {
  const headers = { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = csrf;
  const res = await fetch(path.startsWith('http') ? path : BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [p] = c.split(';');
    const i = p.indexOf('=');
    cookies.set(p.slice(0, i), p.slice(i + 1));
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, json, text };
}
export async function call(method, path, body) {
  const r = await raw(method, path, body);
  if (r.status >= 400) throw new Error(`${method} ${path} → ${r.status} ${r.text.slice(0, 300)}`);
  return r.json ?? r.text;
}
export const get = (p) => call('GET', p),
  post = (p, b = {}) => call('POST', p, b),
  patch = (p, b) => call('PATCH', p, b);
export const sql = (q) =>
  execSync(`psql "${process.env.DATABASE_URL}" -At`, { input: q.replace(/\s+/g, ' ') })
    .toString()
    .trim();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function login(
  email = process.env.UVS_EMAIL ?? 'owner@example.com',
  password = process.env.UVS_PASSWORD ?? 'demo-password-1234',
) {
  csrf = (await get('/auth/csrf')).csrfToken;
  await post('/auth/login', { email, password });
  csrf = (await get('/auth/csrf')).csrfToken;
}
export async function until(fn, what, ms = 180000, every = 1500) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout: ${what}`);
    await sleep(every);
  }
}
export function resetSession() {
  cookies.clear();
  csrf = '';
}
