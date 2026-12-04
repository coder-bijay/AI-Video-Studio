/** Phase 13 — metrics export: auth, cardinality-safe labels, caching, DB aggregation. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { PrismaClient } from '@avs/database';
import { config, type Db, type Queues } from '../common/common';
import { cached, databaseCollector, httpMetrics, registry, routeLabel } from './metrics';
import { MetricsController, tokenMatches } from './metrics.controller';

test('token check needs the exact bearer token and fails closed when unset', () => {
  const t = 'a-long-enough-metrics-token-123';
  assert.equal(tokenMatches(`Bearer ${t}`, t), true);
  assert.equal(tokenMatches(`Bearer ${t}x`, t), false);
  assert.equal(tokenMatches(t, t), false, 'scheme is required');
  assert.equal(tokenMatches(undefined, t), false);
  assert.equal(tokenMatches('Bearer ', ''), false);
});

test('route labels use the template, never ids', () => {
  const matched = { baseUrl: '', route: { path: '/api/v1/projects/:id' }, path: '/api/v1/projects/ck123' } as unknown as Request;
  assert.equal(routeLabel(matched), '/api/v1/projects/:id');
  assert.equal(routeLabel({ baseUrl: '', path: '/random/ck123' } as unknown as Request), 'unmatched');
});

test('the HTTP middleware records count and latency per method/route/status', async () => {
  const res = Object.assign(new EventEmitter(), { statusCode: 404 }) as unknown as Response;
  const req = { method: 'GET', baseUrl: '', path: '/nope/1' } as unknown as Request;
  let called = false;
  httpMetrics(req, res, () => (called = true));
  (res as unknown as EventEmitter).emit('finish');
  assert.ok(called);
  const text = await registry.render();
  assert.match(text, /avs_http_requests_total\{method="GET",route="unmatched",status="404"\} 1/);
  assert.match(text, /avs_http_request_duration_seconds_count\{method="GET",route="unmatched",status="404"\} 1/);
});

test('collector results are cached for the TTL', async () => {
  let calls = 0;
  let t = 0;
  const c = cached(
    15_000,
    async () => (calls++, []),
    () => t,
  );
  await c();
  t = 14_999;
  await c();
  assert.equal(calls, 1);
  t = 15_000;
  await c();
  assert.equal(calls, 2);
});

test('database collector maps aggregates to metric families', async () => {
  const db = {
    $queryRaw: async () => [
      { type: 'RENDER', status: 'COMPLETED', jobs: 3n, seconds: 90 },
      { type: 'RENDER', status: 'RUNNING', jobs: 1n, seconds: 5 },
    ],
    usageEvent: {
      groupBy: async () => [{ provider: 'elevenlabs', operation: 'tts', success: true, _count: { _all: 4 }, _sum: { latencyMs: 2500, costUsd: 0.12 } }],
    },
    video: { groupBy: async () => [{ renderStatus: 'READY', _count: { _all: 2 } }] },
    publishJob: { groupBy: async () => [{ platform: 'YOUTUBE', status: 'FAILED', _count: { _all: 1 } }] },
  } as unknown as PrismaClient;
  const families = await databaseCollector(db)();
  const get = (name: string) => families.find((f) => f.name === name)!.samples;
  assert.deepEqual(get('avs_jobs'), [
    { labels: { type: 'RENDER', status: 'COMPLETED' }, value: 3 },
    { labels: { type: 'RENDER', status: 'RUNNING' }, value: 1 },
  ]);
  assert.deepEqual(get('avs_job_duration_seconds_sum'), [{ labels: { type: 'RENDER', status: 'COMPLETED' }, value: 90 }], 'only finished jobs');
  assert.equal(get('avs_provider_latency_seconds_total')[0]!.value, 2.5);
  assert.equal(get('avs_provider_cost_usd_total')[0]!.value, 0.12);
  assert.deepEqual(get('avs_provider_calls_total')[0]!.labels, { provider: 'elevenlabs', operation: 'tts', success: 'true' });
  assert.equal(get('avs_videos')[0]!.labels!.render_status, 'READY');
  assert.equal(get('avs_publish_jobs')[0]!.value, 1);
});

test('endpoint: 404 when disabled, 401 with a wrong token, text when authorized', async () => {
  // Not booted, so no collectors touch Redis/Postgres; collector failures are covered in @avs/logger.
  const ctrl = new MetricsController({ client: {} } as unknown as Db, { client: {} } as unknown as Queues);
  const req = (auth?: string) => ({ get: () => auth }) as unknown as Request;
  const cfg = config as { METRICS_TOKEN: string };
  const original = cfg.METRICS_TOKEN;
  try {
    cfg.METRICS_TOKEN = '';
    await assert.rejects(ctrl.metrics(req('Bearer anything')), NotFoundException);
    cfg.METRICS_TOKEN = 'scrape-token-for-tests-0001';
    await assert.rejects(ctrl.metrics(req('Bearer wrong')), UnauthorizedException);
    const text = await ctrl.metrics(req('Bearer scrape-token-for-tests-0001'));
    assert.match(text, /# TYPE avs_http_requests_total counter/);
  } finally {
    cfg.METRICS_TOKEN = original;
  }
});
