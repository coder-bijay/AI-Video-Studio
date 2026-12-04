/**
 * Operator CLI (Phase 14). See docs/runbooks.md → "Backups and restore drill".
 *
 *   node dist/main.js backup             → BACKUP_DIR/<timestamp>/{db.dump, objects/, manifest.json}
 *   node dist/main.js restore <dir>      → scratch DB (RESTORE_DATABASE_URL) + scratch bucket (RESTORE_S3_BUCKET)
 *   node dist/main.js verify             → checks the scratch copy; exit 1 on any problem
 *   node dist/main.js drill              → backup + restore + verify, timed; drops the scratch copy after
 */
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import {
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { PrismaClient } from '@avs/database';
import { createLogger } from '@avs/logger';
import {
  dumpDatabase,
  mirrorBucket,
  readAll,
  readManifest,
  repoMigrationNames,
  restoreBucket,
  restoreDatabase,
  verifyRestore,
  writeManifest,
  type BucketClient,
  type VerifyReport,
  type VerifyStore,
} from './drill';
import { assertScratchBucket, assertScratchDatabase } from './guards';

const log = createLogger('ops');

function env(name: string, fallback?: string): string {
  const v = process.env[name] || fallback;
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

function s3Client(): S3Client {
  return new S3Client({
    endpoint: env('S3_ENDPOINT'),
    region: env('S3_REGION', 'us-east-1'),
    forcePathStyle: true,
    credentials: { accessKeyId: env('S3_ACCESS_KEY'), secretAccessKey: env('S3_SECRET_KEY') },
  });
}

export function bucketClient(s3: S3Client): BucketClient {
  return {
    async *list(Bucket) {
      let ContinuationToken: string | undefined;
      do {
        const page = await s3.send(new ListObjectsV2Command({ Bucket, ContinuationToken }));
        for (const o of page.Contents ?? []) if (o.Key) yield { key: o.Key, size: o.Size ?? 0 };
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (ContinuationToken);
    },
    async get(Bucket, Key) {
      return (await s3.send(new GetObjectCommand({ Bucket, Key }))).Body as Readable;
    },
    async put(Bucket, Key, Body) {
      await s3.send(new PutObjectCommand({ Bucket, Key, Body }));
    },
    async ensureBucket(Bucket) {
      try {
        await s3.send(new HeadBucketCommand({ Bucket }));
      } catch {
        await s3.send(new CreateBucketCommand({ Bucket }));
      }
    },
    async emptyAndDeleteBucket(Bucket) {
      try {
        await s3.send(new HeadBucketCommand({ Bucket }));
      } catch {
        return;
      }
      const keys: string[] = [];
      for await (const o of this.list(Bucket)) keys.push(o.key);
      for (let i = 0; i < keys.length; i += 1000)
        await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
      await s3.send(new DeleteBucketCommand({ Bucket }));
    },
  };
}

export function prismaVerifyStore(db: PrismaClient): VerifyStore {
  return {
    async appliedMigrations() {
      const rows = await db.$queryRaw<{ migration_name: string }[]>`
        SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
      return rows.map((r) => r.migration_name);
    },
    approvedVideos() {
      return db.video.findMany({ where: { approvals: { some: { decision: 'APPROVED' } } }, select: { id: true, storageKey: true, checksum: true } });
    },
    sampleAssets(limit) {
      return db.$queryRaw<{ id: string; storageKey: string; checksum: string }[]>`
        SELECT id, "storageKey", checksum FROM "Asset" WHERE confirmed = true ORDER BY random() LIMIT ${limit}`;
    },
    async counts() {
      const [users, projects, contentItems, videos, assets, publishJobs, auditEvents] = await Promise.all([
        db.user.count(),
        db.project.count(),
        db.contentItem.count(),
        db.video.count(),
        db.asset.count(),
        db.publishJob.count(),
        db.auditEvent.count(),
      ]);
      return { users, projects, contentItems, videos, assets, publishJobs, auditEvents };
    },
  };
}

/** Drops and recreates the scratch database (name already checked by assertScratchDatabase). */
async function recreateScratchDatabase(adminUrl: string, name: string) {
  const admin = new PrismaClient({ datasourceUrl: adminUrl });
  try {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.$disconnect();
  }
}

async function dropScratchDatabase(adminUrl: string, name: string) {
  const admin = new PrismaClient({ datasourceUrl: adminUrl });
  try {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } finally {
    await admin.$disconnect();
  }
}

const timed = async <T>(fn: () => Promise<T>): Promise<[T, number]> => {
  const t = Date.now();
  const r = await fn();
  return [r, (Date.now() - t) / 1000];
};

async function backup(s3: BucketClient) {
  const dir = resolve(env('BACKUP_DIR', './backups'), new Date().toISOString().replace(/[:.]/g, '-'));
  const bucket = env('S3_BUCKET');
  const bytes = await dumpDatabase(env('PG_DUMP_CMD', 'pg_dump'), env('DATABASE_URL'), join(dir, 'db.dump'));
  const objects = await mirrorBucket(s3, bucket, dir);
  await writeManifest(dir, { createdAt: new Date().toISOString(), bucket, database: { file: 'db.dump', bytes }, objects });
  return { dir, dbBytes: bytes, objects: objects.length, objectBytes: objects.reduce((a, o) => a + o.size, 0) };
}

function scratchTargets() {
  const sourceUrl = env('DATABASE_URL');
  const targetUrl = env('RESTORE_DATABASE_URL');
  const name = assertScratchDatabase(sourceUrl, targetUrl);
  const bucket = env('RESTORE_S3_BUCKET', `${env('S3_BUCKET')}-restore-drill`);
  assertScratchBucket(env('S3_BUCKET'), bucket);
  return { targetUrl, name, bucket, adminUrl: env('RESTORE_ADMIN_DATABASE_URL', sourceUrl) };
}

async function restore(s3: BucketClient, dir: string) {
  const t = scratchTargets();
  const manifest = await readManifest(dir);
  await recreateScratchDatabase(t.adminUrl, t.name);
  await restoreDatabase(env('PG_RESTORE_CMD', 'pg_restore'), t.targetUrl, join(dir, manifest.database.file));
  await s3.emptyAndDeleteBucket(t.bucket);
  await restoreBucket(s3, t.bucket, dir, manifest.objects);
  return { database: t.name, bucket: t.bucket, objects: manifest.objects.length };
}

async function verify(s3: BucketClient): Promise<VerifyReport> {
  const t = scratchTargets();
  const db = new PrismaClient({ datasourceUrl: t.targetUrl });
  try {
    const migrations = await repoMigrationNames(env('MIGRATIONS_DIR', resolve(__dirname, '../../../packages/database/prisma/migrations')));
    return await verifyRestore(
      prismaVerifyStore(db),
      async (key) => {
        try {
          return await readAll(await s3.get(t.bucket, key));
        } catch {
          return null;
        }
      },
      migrations,
      Number(process.env.VERIFY_ASSET_SAMPLE ?? 200),
    );
  } finally {
    await db.$disconnect();
  }
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const s3 = bucketClient(s3Client());
  if (cmd === 'backup') return log.info('backup complete', await backup(s3));
  if (cmd === 'restore') {
    if (!arg) throw new Error('usage: restore <backup dir>');
    return log.info('restore complete', await restore(s3, resolve(arg)));
  }
  if (cmd === 'verify') {
    const report = await verify(s3);
    (report.ok ? log.info : log.error)('verify', { ...report });
    process.exitCode = report.ok ? 0 : 1;
    return;
  }
  if (cmd === 'drill') {
    const t = scratchTargets();
    const [b, backupSec] = await timed(() => backup(s3));
    const [r, restoreSec] = await timed(() => restore(s3, b.dir));
    const [report, verifySec] = await timed(() => verify(s3));
    if (process.env.KEEP_SCRATCH !== 'true') {
      await s3.emptyAndDeleteBucket(t.bucket);
      await dropScratchDatabase(t.adminUrl, t.name);
    }
    const summary = {
      ok: report.ok,
      seconds: { backup: backupSec, restore: restoreSec, verify: verifySec, restoreToVerified: restoreSec + verifySec },
      backup: b,
      restore: r,
      verify: report,
    };
    (report.ok ? log.info : log.error)('restore drill', summary);
    process.exitCode = report.ok ? 0 : 1;
    return;
  }
  throw new Error('usage: main.js backup | restore <dir> | verify | drill');
}

if (require.main === module) {
  main().catch((e: Error) => {
    log.error('ops command failed', { err: e.message });
    process.exitCode = 1;
  });
}
