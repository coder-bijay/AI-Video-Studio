import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cookieSecure, loadApiConfig } from './app-config.js';

/** `.env.example` as `pnpm dev` copies it: every line, blanks included (QA audit, Dec 2026). */
function envExample(): Record<string, string> {
  const file = fileURLToPath(new URL('../../../../.env.example', import.meta.url));
  const env: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m?.[1]) env[m[1]] = m[2] ?? '';
  }
  return env;
}

describe('API config', () => {
  it('starts from a copy of .env.example once the required secrets are filled in', () => {
    const env = {
      ...envExample(),
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
    };
    expect(envExample().COOKIE_SECURE).toBe('');
    const cfg = loadApiConfig(env);
    expect(cfg.COOKIE_SECURE).toBeUndefined();
    expect(cookieSecure(cfg)).toBe(false);
    expect(cfg.S3_REGION).toBe('us-east-1');
  });

  it('still reads an explicit COOKIE_SECURE', () => {
    const base = {
      ...envExample(),
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
    };
    expect(cookieSecure(loadApiConfig({ ...base, COOKIE_SECURE: 'true' }))).toBe(true);
    expect(cookieSecure(loadApiConfig({ ...base, COOKIE_SECURE: '0' }))).toBe(false);
  });
});
