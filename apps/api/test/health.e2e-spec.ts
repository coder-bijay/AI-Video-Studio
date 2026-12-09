import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { API_CONFIG, type ApiConfig } from '../src/config/app-config.js';
import { HealthService } from '../src/health/health.service.js';
import { PRISMA, REDIS, STORAGE } from '../src/infra/tokens.js';

describe('Health (e2e)', () => {
  let app: INestApplication;
  let dbUp = true;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PRISMA)
      .useValue({ $disconnect: async () => undefined })
      .overrideProvider(REDIS)
      .useValue({ quit: async () => 'OK' })
      .overrideProvider(STORAGE)
      .useValue({ ensureBucket: async () => undefined })
      .overrideProvider(HealthService)
      .useValue({
        readiness: async () => ({
          status: dbUp ? 'ok' : 'degraded',
          checks: { database: dbUp ? 'up' : 'down', redis: 'up', storage: 'up' },
        }),
      })
      .compile();
    app = configureApp(mod.createNestApplication(), mod.get<ApiConfig>(API_CONFIG));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health is public and returns a request id', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('echoes a valid inbound request id and ignores malformed ones', async () => {
    const ok = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('x-request-id', 'abc-123');
    expect(ok.headers['x-request-id']).toBe('abc-123');
    const bad = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('x-request-id', 'a b<script>');
    expect(bad.headers['x-request-id']).not.toBe('a b<script>');
  });

  it('GET /api/v1/health/ready returns 503 when a dependency is down', async () => {
    dbUp = false;
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(res.body.checks.database).toBe('down');
    dbUp = true;
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
  });

  it('sets security headers', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
