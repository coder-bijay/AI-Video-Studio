import { createHash } from 'node:crypto';
import { HttpException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@uvs/database';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PasswordService } from '../src/auth/password.service.js';
import { configureApp } from '../src/bootstrap.js';
import { API_CONFIG, type ApiConfig } from '../src/config/app-config.js';
import { QueueService } from '../src/infra/queue.service.js';
import { PRISMA, REDIS, STORAGE } from '../src/infra/tokens.js';

/** Records enqueued jobs instead of talking to Redis. Set `failing` to simulate an outage. */
export class FakeQueueService {
  jobs: { queue: string; name: string; payload: unknown; jobId?: string; delayMs?: number }[] = [];
  removed: string[] = [];
  failing = false;
  enqueue(
    queue: string,
    name: string,
    payload: { generationJobId?: string; entityId: string },
    opts: { jobId?: string; delayMs?: number } = {},
  ) {
    if (this.failing)
      return Promise.reject(
        new HttpException(
          {
            code: 'QUEUE_UNAVAILABLE',
            message: 'Background processing is unavailable. Try again shortly.',
          },
          503,
        ),
      );
    this.jobs.push({ queue, name, payload, ...opts });
    return Promise.resolve(opts.jobId ?? `${name}:${payload.generationJobId ?? payload.entityId}`);
  }
  /** Generation jobs whose queue entry vanished (worker died, Redis lost its data). */
  lost = new Set<string>();
  heldGenerationJobIds() {
    if (this.failing) return Promise.resolve(null);
    const ids = this.jobs
      .map((j) => (j.payload as { generationJobId?: string }).generationJobId)
      .filter((x): x is string => !!x && !this.lost.has(x));
    return Promise.resolve(new Set(ids));
  }
  remove(_queue: string, jobId: string) {
    this.removed.push(jobId);
    return Promise.resolve(true);
  }
  /** Dead letters per queue, as the workers would leave them. */
  letters: {
    queue: string;
    id: string;
    name: string;
    original: unknown;
    failedReason: string;
    originalJobId: string | null;
    at: Date;
  }[] = [];
  counts(_queue: string) {
    return Promise.resolve(
      this.failing
        ? null
        : {
            waiting: 1,
            active: 0,
            delayed: 0,
            failed: 0,
            completed: 3,
            deadLetters: this.letters.filter((l) => l.queue === _queue).length,
          },
    );
  }
  deadLetters(queue: string) {
    if (this.failing) return Promise.reject(new Error('redis down'));
    return Promise.resolve(this.letters.filter((l) => l.queue === queue));
  }
  removeDeadLetter(queue: string, id: string) {
    this.letters = this.letters.filter((l) => !(l.queue === queue && l.id === id));
    return Promise.resolve();
  }
  onApplicationShutdown() {
    return Promise.resolve();
  }
}

/** In-memory stand-in for the private bucket; signed URLs are opaque fakes. */
export class FakeStorage {
  objects = new Map<string, { body: Uint8Array; contentType: string }>();
  deleted: string[] = [];
  ensureBucket = () => Promise.resolve();
  isHealthy = () => Promise.resolve(true);
  presignUpload(key: string, contentType: string, ttl = 900) {
    return Promise.resolve(
      `https://storage.test/upload/${key}?ct=${contentType}&ttl=${String(ttl)}&sig=x`,
    );
  }
  presignDownload(key: string, ttl = 600) {
    return Promise.resolve(`https://storage.test/download/${key}?ttl=${String(ttl)}&sig=x`);
  }
  /** What a browser PUT to the signed URL would do. */
  upload(key: string, body: Uint8Array, contentType: string) {
    this.objects.set(key, { body, contentType });
  }
  put(key: string, body: Uint8Array, contentType: string) {
    this.objects.set(key, { body, contentType });
    return Promise.resolve({ checksum: 'x' });
  }
  head(key: string) {
    const o = this.objects.get(key);
    return Promise.resolve(o ? { size: o.body.byteLength, contentType: o.contentType } : null);
  }
  getRange(key: string, length: number) {
    return Promise.resolve((this.objects.get(key)?.body ?? new Uint8Array()).slice(0, length));
  }
  sha256(key: string) {
    const o = this.objects.get(key);
    if (!o) return Promise.reject(new Error(`Missing object: ${key}`));
    return Promise.resolve(createHash('sha256').update(o.body).digest('hex'));
  }
  getBytes(key: string) {
    return Promise.resolve(this.objects.get(key)?.body ?? new Uint8Array());
  }
  delete(key: string) {
    this.deleted.push(key);
    this.objects.delete(key);
    return Promise.resolve();
  }
}

export interface TestApp {
  app: INestApplication;
  prisma: PrismaClient;
  config: ApiConfig;
  queue: FakeQueueService;
  storage: FakeStorage;
  close: () => Promise<void>;
}

/** Boots the real AppModule on the test database; Redis and object storage are stubbed. */
export async function createTestApp(): Promise<TestApp> {
  const queue = new FakeQueueService();
  const storage = new FakeStorage();
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(REDIS)
    .useValue({ quit: async () => 'OK', status: 'ready', ping: async () => 'PONG' })
    .overrideProvider(STORAGE)
    .useValue(storage)
    .overrideProvider(QueueService)
    .useValue(queue)
    .compile();
  const config = mod.get<ApiConfig>(API_CONFIG);
  const app = configureApp(mod.createNestApplication(), config);
  await app.init();
  const prisma = mod.get<PrismaClient>(PRISMA);
  return { app, prisma, config, queue, storage, close: () => app.close() };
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
