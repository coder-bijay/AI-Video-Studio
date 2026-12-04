/** Phase 14 — restore drill: scratch-only guards, manifest integrity, verification rules. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { mirrorBucket, restoreBucket, splitPassword, verifyRestore, type BucketClient, type VerifyStore } from './drill';
import { assertScratchBucket, assertScratchDatabase, commandArgv, safeKeyPath } from './guards';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const SRC = 'postgresql://postgres:pw@db:5432/universal_video';

test('restores only ever target a scratch database and bucket', () => {
  assert.equal(assertScratchDatabase(SRC, 'postgresql://postgres:pw@db:5432/universal_video_restore_drill'), 'universal_video_restore_drill');
  assert.throws(() => assertScratchDatabase(SRC, SRC), /over the source/);
  assert.throws(() => assertScratchDatabase(SRC, 'postgresql://postgres:pw@db:5432/universal_video_copy'), /must contain restore/);
  assert.throws(() => assertScratchDatabase(SRC, 'postgresql://postgres:pw@db:5432/x";drop'), /letters, digits/);
  assert.doesNotThrow(() => assertScratchBucket('assets', 'assets-restore-drill'));
  assert.throws(() => assertScratchBucket('assets-drill', 'assets-drill'), /over the source/);
  assert.throws(() => assertScratchBucket('assets', 'assets-copy'), /must contain/);
});

test('object keys cannot escape the backup folder; commands are split without a shell', () => {
  assert.equal(safeKeyPath('u1/p1/a.png'), 'u1/p1/a.png');
  for (const bad of ['../etc/passwd', '/abs', 'a//b', 'a/./b', 'a\\b', '']) assert.throws(() => safeKeyPath(bad), /Unsafe/, bad);
  assert.deepEqual(commandArgv(' docker exec -i pg  pg_dump '), ['docker', 'exec', '-i', 'pg', 'pg_dump']);
});

test('the database password is taken out of the URL (it goes in PGPASSWORD, not argv)', () => {
  const { url, password } = splitPassword('postgresql://postgres:s%40cret@db:5432/app?sslmode=require');
  assert.equal(password, 's@cret');
  assert.equal(url, 'postgresql://postgres@db:5432/app?sslmode=require');
  assert.equal(splitPassword('postgresql://db/app').password, undefined);
});

function memBucket(initial: Record<string, string> = {}) {
  const buckets = new Map<string, Map<string, Buffer>>([['src', new Map(Object.entries(initial).map(([k, v]) => [k, Buffer.from(v)]))]]);
  const client: BucketClient = {
    async *list(b) {
      for (const [key, v] of buckets.get(b) ?? []) yield { key, size: v.length };
    },
    async get(b, k) {
      return Readable.from([buckets.get(b)!.get(k)!]);
    },
    async put(b, k, body) {
      buckets.get(b)!.set(k, body);
    },
    async ensureBucket(b) {
      if (!buckets.has(b)) buckets.set(b, new Map());
    },
    async emptyAndDeleteBucket(b) {
      buckets.delete(b);
    },
  };
  return { client, buckets };
}

test('mirror → restore round-trips objects, and a corrupted backup copy is refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drill-'));
  try {
    const { client, buckets } = memBucket({ 'u1/p1/a.png': 'AAA', 'u1/p1/b.mp4': 'BBBB' });
    const manifest = await mirrorBucket(client, 'src', dir);
    assert.deepEqual(
      manifest.map((m) => [m.key, m.size, m.sha256]),
      [
        ['u1/p1/a.png', 3, sha('AAA')],
        ['u1/p1/b.mp4', 4, sha('BBBB')],
      ],
    );
    await restoreBucket(client, 'scratch-drill', dir, manifest);
    assert.equal(buckets.get('scratch-drill')!.get('u1/p1/b.mp4')!.toString(), 'BBBB');

    await writeFile(join(dir, 'objects/u1/p1/a.png'), 'tampered');
    await assert.rejects(restoreBucket(client, 'scratch-drill-2', dir, manifest), /corrupt/);
    assert.equal(await readFile(join(dir, 'objects/u1/p1/b.mp4'), 'utf8'), 'BBBB');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('verify passes a faithful copy and names every problem in a broken one', async () => {
  const objects: Record<string, string> = { 'v/ok.mp4': 'video', 'a/ok.png': 'img', 'a/bad.png': 'changed' };
  const store = (migrations: string[]): VerifyStore => ({
    appliedMigrations: async () => migrations,
    approvedVideos: async () => [
      { id: 'v1', storageKey: 'v/ok.mp4', checksum: sha('video') },
      { id: 'v2', storageKey: 'v/gone.mp4', checksum: sha('x') },
    ],
    sampleAssets: async () => [
      { id: 'a1', storageKey: 'a/ok.png', checksum: sha('img') },
      { id: 'a2', storageKey: 'a/bad.png', checksum: sha('original') },
    ],
    counts: async () => ({ users: 1 }),
  });
  const read = async (k: string) => (k in objects ? Buffer.from(objects[k]!) : null);

  const broken = await verifyRestore(store(['m1']), read, ['m1', 'm2']);
  assert.equal(broken.ok, false);
  assert.deepEqual(broken.migrations.missing, ['m2']);
  assert.deepEqual(broken.approvedVideos.problems, ['video v2: object missing']);
  assert.deepEqual(broken.assets.problems, ['asset a2: checksum mismatch']);

  const good = await verifyRestore(
    { ...store(['m1', 'm2']), approvedVideos: async () => [{ id: 'v1', storageKey: 'v/ok.mp4', checksum: sha('video') }], sampleAssets: async () => [] },
    read,
    ['m1', 'm2'],
  );
  assert.equal(good.ok, true);
});
