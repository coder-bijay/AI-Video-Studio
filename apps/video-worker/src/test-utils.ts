import type { PrismaClient } from '@uvs/database';
import type { MediaStorage } from './handlers/media.js';

/** In-memory object storage for handler tests. */
export class MemoryStorage implements MediaStorage {
  objects = new Map<string, { body: Uint8Array; contentType: string }>();
  put(key: string, body: Uint8Array, contentType: string) {
    this.objects.set(key, { body, contentType });
    return Promise.resolve({ checksum: `sha-${String(this.objects.size)}` });
  }
  getBytes(key: string) {
    const o = this.objects.get(key);
    return o ? Promise.resolve(o.body) : Promise.reject(new Error(`missing object ${key}`));
  }
  head(key: string) {
    const o = this.objects.get(key);
    return Promise.resolve(o ? { size: o.body.byteLength, contentType: o.contentType } : null);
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
