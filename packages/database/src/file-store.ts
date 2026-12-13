import type { PrismaClient } from './generated/prisma/client.js';

/** The subset of @uvs/storage's FileStore kept here so the database package needs no storage dependency. */
export interface DatabaseFileStore {
  put(key: string, data: Uint8Array, contentType: string, sha256: string): Promise<void>;
  get(key: string): Promise<{ data: Uint8Array; contentType: string; sha256: string } | null>;
  head(key: string): Promise<{ size: number; contentType: string; sha256: string } | null>;
  delete(key: string): Promise<void>;
  ping(): Promise<boolean>;
}

/** Files in the StoredFile table: the storage used when no S3 bucket is set up. */
export function createDatabaseFileStore(prisma: PrismaClient): DatabaseFileStore {
  return {
    async put(key, data, contentType, sha256) {
      const bytes = new Uint8Array(data);
      await prisma.storedFile.upsert({
        where: { key },
        create: { key, contentType, size: bytes.length, sha256, data: bytes },
        update: { contentType, size: bytes.length, sha256, data: bytes, createdAt: new Date() },
      });
    },
    async get(key) {
      const f = await prisma.storedFile.findUnique({
        where: { key },
        select: { data: true, contentType: true, sha256: true },
      });
      return f
        ? { data: new Uint8Array(f.data), contentType: f.contentType, sha256: f.sha256 }
        : null;
    },
    async head(key) {
      return prisma.storedFile.findUnique({
        where: { key },
        select: { size: true, contentType: true, sha256: true },
      });
    },
    async delete(key) {
      await prisma.storedFile.deleteMany({ where: { key } });
    },
    async ping() {
      try {
        await prisma.storedFile.count({ take: 1 });
        return true;
      } catch {
        return false;
      }
    },
  };
}
