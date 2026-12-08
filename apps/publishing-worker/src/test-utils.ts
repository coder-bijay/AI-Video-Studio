import type { PrismaClient } from '@uvs/database';
import type { PublishStorage } from './handlers/publish.js';

/** In-memory object storage for handler tests. */
export class MemoryStorage implements PublishStorage {
  objects = new Map<string, Uint8Array>();
  put(key: string, body: Uint8Array) {
    this.objects.set(key, body);
  }
  getBytes(key: string) {
    const o = this.objects.get(key);
    return o ? Promise.resolve(o) : Promise.reject(new Error(`missing object ${key}`));
  }
  presignDownload(key: string) {
    return Promise.resolve(`https://storage.test/${key}?signed=1`);
  }
}

/** Wipe all tables (test database only). */
export async function resetDb(prisma: PrismaClient) {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.includes('_test')) throw new Error('Refusing to reset a non-test database');
  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`,
  );
  await prisma.$executeRawUnsafe(
    `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`,
  );
}
