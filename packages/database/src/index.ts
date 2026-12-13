import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

export * from './generated/prisma/client.js';

/**
 * A `?schema=<name>` parameter (as Prisma Migrate understands it) puts the tables in that
 * PostgreSQL schema, so the app can share a database with other data. Default: `public`.
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  const schema = schemaOf(databaseUrl);
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }, schema ? { schema } : undefined),
  });
}

export function schemaOf(databaseUrl: string): string | undefined {
  try {
    return new URL(databaseUrl).searchParams.get('schema') ?? undefined;
  } catch {
    return undefined;
  }
}

/** Cheap readiness probe used by /health/ready endpoints. */
export async function isDatabaseHealthy(client: PrismaClient): Promise<boolean> {
  try {
    await client.$queryRawUnsafe('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
export * from './usage.js';
export * from './dead-letter.js';
export * from './lost-jobs.js';
export * from './file-store.js';
