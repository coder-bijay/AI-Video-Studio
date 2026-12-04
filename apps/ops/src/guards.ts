/**
 * Safety rails: a restore may only ever write to a scratch database and a scratch bucket.
 * A mistyped variable must fail loudly instead of overwriting production.
 */
const SCRATCH_RE = /(restore|drill|scratch)/i;

export function databaseName(url: string): string {
  const u = new URL(url);
  const name = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (!/^[A-Za-z0-9_]{1,63}$/.test(name)) throw new Error('Database name must be 1–63 letters, digits or underscores');
  return name;
}

export function assertScratchDatabase(sourceUrl: string, targetUrl: string) {
  const src = new URL(sourceUrl);
  const dst = new URL(targetUrl);
  const srcName = databaseName(sourceUrl);
  const dstName = databaseName(targetUrl);
  if (src.host === dst.host && srcName === dstName) throw new Error('Refusing to restore over the source database');
  if (!SCRATCH_RE.test(dstName)) throw new Error(`Restore target "${dstName}" must contain restore, drill or scratch`);
  return dstName;
}

export function assertScratchBucket(source: string, target: string) {
  if (source === target) throw new Error('Refusing to restore over the source bucket');
  if (!SCRATCH_RE.test(target)) throw new Error(`Restore bucket "${target}" must contain restore, drill or scratch`);
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(target)) throw new Error('Invalid bucket name');
}

/** Object keys become file paths in the backup folder: reject anything that could escape it. */
export function safeKeyPath(key: string): string {
  if (!key || key.startsWith('/') || key.split('/').some((p) => p === '..' || p === '.' || p === '') || key.includes('\\') || key.includes('\0'))
    throw new Error(`Unsafe object key: ${JSON.stringify(key).slice(0, 80)}`);
  return key;
}

/** Splits a command from an env var ("docker exec -i pg pg_dump") into argv; no shell involved. */
export function commandArgv(cmd: string): [string, ...string[]] {
  const parts = cmd.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) throw new Error('Empty command');
  return parts as [string, ...string[]];
}
