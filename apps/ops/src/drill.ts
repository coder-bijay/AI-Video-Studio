/**
 * Phase 14 — backup, restore and the restore drill.
 *
 *   backup   pg_dump (custom format) + every object in the bucket, with a manifest
 *   restore  into a scratch database + scratch bucket only (see guards.ts)
 *   verify   the restored copy is usable: migrations match the repo, every approved video's
 *            object exists and matches the checksum its approval is bound to, and a sample of
 *            confirmed assets match theirs
 *   drill    all three, timed, then drops the scratch copy (unless KEEP_SCRATCH=true)
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { commandArgv, safeKeyPath } from './guards';

export interface ManifestEntry {
  key: string;
  size: number;
  sha256: string;
}

export interface Manifest {
  createdAt: string;
  bucket: string;
  database: { file: string; bytes: number };
  objects: ManifestEntry[];
}

/* ------------------------------ external commands ------------------------------ */

/**
 * The password never goes on the command line (visible in `ps`): it is removed from the URL
 * and handed over as PGPASSWORD. (A `docker exec` wrapper needs `-e PGPASSWORD` to pass it on.)
 */
export function splitPassword(databaseUrl: string): { url: string; password: string | undefined } {
  const u = new URL(databaseUrl);
  const password = u.password ? decodeURIComponent(u.password) : undefined;
  u.password = '';
  return { url: u.toString(), password };
}

function runCommand(cmd: string, args: string[], io: { stdout?: NodeJS.WritableStream; stdin?: Readable; password?: string }): Promise<void> {
  const [bin, ...pre] = commandArgv(cmd);
  return new Promise((resolve, reject) => {
    const env = io.password ? { ...process.env, PGPASSWORD: io.password } : process.env;
    const child = spawn(bin, [...pre, ...args], { env, stdio: [io.stdin ? 'pipe' : 'ignore', io.stdout ? 'pipe' : 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-4000)));
    if (io.stdout) child.stdout!.pipe(io.stdout);
    if (io.stdin) io.stdin.pipe(child.stdin!);
    child.on('error', reject);
    // Credentials can appear in connection errors: report the exit code and a redacted tail.
    child.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(
              `${bin} exited with ${code}: ${stderr
                .replace(/postgres(ql)?:\/\/[^\s'"]+/g, '<db-url>')
                .trim()
                .slice(-500)}`,
            ),
          ),
    );
  });
}

export async function dumpDatabase(pgDump: string, databaseUrl: string, file: string) {
  await mkdir(dirname(file), { recursive: true });
  const out = createWriteStream(file);
  const done = new Promise<void>((resolve, reject) => out.on('finish', resolve).on('error', reject));
  const { url, password } = splitPassword(databaseUrl);
  await runCommand(pgDump, ['--format=custom', '--no-owner', '--no-acl', `--dbname=${url}`], { stdout: out, password });
  await done;
  return (await stat(file)).size;
}

export async function restoreDatabase(pgRestore: string, targetUrl: string, file: string) {
  const { url, password } = splitPassword(targetUrl);
  await runCommand(pgRestore, ['--no-owner', '--no-acl', '--exit-on-error', `--dbname=${url}`], { stdin: createReadStream(file), password });
}

/* ------------------------------- object storage -------------------------------- */

export interface BucketClient {
  list(bucket: string): AsyncIterable<{ key: string; size: number }>;
  get(bucket: string, key: string): Promise<Readable>;
  put(bucket: string, key: string, body: Buffer): Promise<void>;
  ensureBucket(bucket: string): Promise<void>;
  emptyAndDeleteBucket(bucket: string): Promise<void>;
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function readAll(r: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of r) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

export async function mirrorBucket(s3: BucketClient, bucket: string, dir: string): Promise<ManifestEntry[]> {
  const entries: ManifestEntry[] = [];
  for await (const o of s3.list(bucket)) {
    const path = join(dir, 'objects', safeKeyPath(o.key));
    await mkdir(dirname(path), { recursive: true });
    const hash = createHash('sha256');
    let size = 0;
    const body = await s3.get(bucket, o.key);
    body.on('data', (c: Buffer) => {
      hash.update(c);
      size += c.length;
    });
    await pipeline(body, createWriteStream(path));
    entries.push({ key: o.key, size, sha256: hash.digest('hex') });
  }
  return entries;
}

export async function restoreBucket(s3: BucketClient, bucket: string, dir: string, objects: ManifestEntry[]) {
  await s3.ensureBucket(bucket);
  for (const o of objects) {
    const body = await readFile(join(dir, 'objects', safeKeyPath(o.key)));
    if (sha256(body) !== o.sha256) throw new Error(`Backup copy of ${o.key} is corrupt (checksum differs from the manifest)`);
    await s3.put(bucket, o.key, body);
  }
}

/* ------------------------------------ verify ------------------------------------ */

export interface VerifyStore {
  appliedMigrations(): Promise<string[]>;
  approvedVideos(): Promise<{ id: string; storageKey: string | null; checksum: string | null }[]>;
  sampleAssets(limit: number): Promise<{ id: string; storageKey: string; checksum: string }[]>;
  counts(): Promise<Record<string, number>>;
}

export interface VerifyReport {
  ok: boolean;
  migrations: { expected: number; applied: number; missing: string[] };
  approvedVideos: { checked: number; problems: string[] };
  assets: { checked: number; problems: string[] };
  counts: Record<string, number>;
}

export async function verifyRestore(
  store: VerifyStore,
  readObject: (key: string) => Promise<Buffer | null>,
  repoMigrations: string[],
  assetSample = 200,
): Promise<VerifyReport> {
  const applied = await store.appliedMigrations();
  const missing = repoMigrations.filter((m) => !applied.includes(m));

  const check = async (label: string, key: string | null, checksum: string | null) => {
    if (!key) return `${label}: no stored media`;
    const body = await readObject(key);
    if (!body) return `${label}: object missing`;
    if (checksum && sha256(body) !== checksum) return `${label}: checksum mismatch`;
    return null;
  };

  const videos = await store.approvedVideos();
  const videoProblems = (await Promise.all(videos.map((v) => check(`video ${v.id}`, v.storageKey, v.checksum)))).filter((p): p is string => !!p);
  const assets = await store.sampleAssets(assetSample);
  // Uploads confirmed by the browser carry the client's sha256; generated media carry the worker's.
  const assetProblems = (await Promise.all(assets.map((a) => check(`asset ${a.id}`, a.storageKey, a.checksum || null)))).filter((p): p is string => !!p);

  return {
    ok: missing.length === 0 && videoProblems.length === 0 && assetProblems.length === 0,
    migrations: { expected: repoMigrations.length, applied: applied.length, missing },
    approvedVideos: { checked: videos.length, problems: videoProblems },
    assets: { checked: assets.length, problems: assetProblems },
    counts: await store.counts(),
  };
}

export async function repoMigrationNames(migrationsDir: string): Promise<string[]> {
  return (await readdir(migrationsDir, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

export async function writeManifest(dir: string, m: Manifest) {
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
}

export async function readManifest(dir: string): Promise<Manifest> {
  return JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Manifest;
}

export { readAll };
