import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@uvs/database';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PasswordService } from '../src/auth/password.service.js';
import { configureApp } from '../src/bootstrap.js';
import { API_CONFIG, type ApiConfig } from '../src/config/app-config.js';
import { PRISMA, REDIS, STORAGE } from '../src/infra/tokens.js';

export interface TestApp {
  app: INestApplication;
  prisma: PrismaClient;
  config: ApiConfig;
  close: () => Promise<void>;
}

/** Boots the real AppModule on the test database; Redis and object storage are stubbed. */
export async function createTestApp(): Promise<TestApp> {
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(REDIS)
    .useValue({ quit: async () => 'OK', status: 'ready', ping: async () => 'PONG' })
    .overrideProvider(STORAGE)
    .useValue({ ensureBucket: async () => undefined, isHealthy: async () => true })
    .compile();
  const config = mod.get<ApiConfig>(API_CONFIG);
  const app = configureApp(mod.createNestApplication(), config);
  await app.init();
  const prisma = mod.get<PrismaClient>(PRISMA);
  return { app, prisma, config, close: () => app.close() };
}

/** Wipe all tables between test files (test database only). */
export async function resetDb(prisma: PrismaClient): Promise<void> {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.includes('_test')) throw new Error('Refusing to reset a non-test database');
  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`,
  );
  if (tables.length) {
    await prisma.$executeRawUnsafe(
      `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );
  }
}

export const TEST_PASSWORD = 'correct-horse-battery-staple';

export async function createUser(prisma: PrismaClient, email: string, displayName = 'Test User') {
  const passwordHash = await new PasswordService().hash(TEST_PASSWORD);
  return prisma.user.create({ data: { email, displayName, passwordHash } });
}

/** A supertest agent that keeps cookies and sends the CSRF header like the web app does. */
export async function csrfAgent(app: INestApplication) {
  const agent = request.agent(app.getHttpServer());
  const res = await agent.get('/api/v1/auth/csrf').expect(200);
  const csrf = (res.body as { csrfToken: string }).csrfToken;
  return { agent, csrf };
}

export async function loginAgent(app: INestApplication, email: string) {
  const { agent, csrf } = await csrfAgent(app);
  await agent
    .post('/api/v1/auth/login')
    .set('x-csrf-token', csrf)
    .send({ email, password: TEST_PASSWORD })
    .expect(200);
  return { agent, csrf };
}

/** Extract a cookie value from a Set-Cookie header array. */
export function cookieValue(
  setCookie: string[] | string | undefined,
  name: string,
): string | undefined {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const hit = list.find((c) => c.startsWith(`${name}=`));
  return hit?.split(';')[0]?.slice(name.length + 1);
}
