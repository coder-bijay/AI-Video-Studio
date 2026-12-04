import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MetricsRegistry, renderFamilies } from './metrics';

test('counters aggregate by label set regardless of key order', async () => {
  const r = new MetricsRegistry();
  const c = r.counter('avs_http_requests_total', 'Requests');
  c.inc({ method: 'GET', status: '200' });
  c.inc({ status: '200', method: 'GET' }, 2);
  c.inc({ method: 'POST', status: '500' });
  const text = await r.render();
  assert.match(text, /# TYPE avs_http_requests_total counter/);
  assert.match(text, /avs_http_requests_total\{method="GET",status="200"\} 3/);
  assert.match(text, /avs_http_requests_total\{method="POST",status="500"\} 1/);
  assert.throws(() => c.inc({}, -1));
});

test('histograms emit cumulative buckets, +Inf, sum and count', async () => {
  const r = new MetricsRegistry();
  const h = r.histogram('avs_latency_seconds', 'Latency', [0.1, 1]);
  h.observe({ route: '/a' }, 0.05);
  h.observe({ route: '/a' }, 0.5);
  h.observe({ route: '/a' }, 3);
  const text = await r.render();
  assert.match(text, /avs_latency_seconds_bucket\{route="\/a",le="0.1"\} 1/);
  assert.match(text, /avs_latency_seconds_bucket\{route="\/a",le="1"\} 2/);
  assert.match(text, /avs_latency_seconds_bucket\{route="\/a",le="\+Inf"\} 3/);
  assert.match(text, /avs_latency_seconds_sum\{route="\/a"\} 3.55/);
  assert.match(text, /avs_latency_seconds_count\{route="\/a"\} 3/);
  assert.throws(() => r.histogram('x', 'x', [1, 1]));
});

test('label values are escaped and invalid names are refused', () => {
  const text = renderFamilies([{ name: 'avs_x', help: 'line\nbreak', type: 'gauge', samples: [{ labels: { q: 'a"b\\c\nd' }, value: 1 }] }]);
  assert.match(text, /# HELP avs_x line\\nbreak/);
  assert.ok(text.includes('avs_x{q="a\\"b\\\\c\\nd"} 1'));
  assert.throws(() => renderFamilies([{ name: 'bad-name', help: '', type: 'gauge', samples: [] }]));
  assert.throws(() => renderFamilies([{ name: 'ok', help: '', type: 'gauge', samples: [{ labels: { 'bad-label': 'v' }, value: 1 }] }]));
});

test('a failing collector is counted instead of breaking the scrape', async () => {
  const r = new MetricsRegistry();
  r.collect(async () => [{ name: 'avs_queue_jobs', help: 'Jobs', type: 'gauge', samples: [{ labels: { queue: 'content' }, value: 4 }] }]);
  r.collect(async () => Promise.reject(new Error('redis down')));
  const text = await r.render();
  assert.match(text, /avs_queue_jobs\{queue="content"\} 4/);
  assert.match(text, /avs_metrics_collector_errors\{collector="1"\} 1/);
  assert.ok(text.endsWith('\n'));
});

test('a hanging collector times out instead of stalling the scrape', async () => {
  const r = new MetricsRegistry(20);
  r.collect(() => new Promise(() => undefined));
  const started = Date.now();
  const text = await r.render();
  assert.ok(Date.now() - started < 1000);
  assert.match(text, /avs_metrics_collector_errors\{collector="0"\} 1/);
});
