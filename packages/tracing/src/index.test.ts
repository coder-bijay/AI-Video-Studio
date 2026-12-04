/** Phase 13 — tracing stays off without an endpoint and never exports secrets or query strings. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace-base';
import { RedactingSpanProcessor, scrubAttributes, startTracing, stripQuery } from './index';

test('disabled unless an OTLP endpoint is configured', async () => {
  const h = startTracing('api', {});
  assert.equal(h.enabled, false);
  await h.shutdown();
});

test('query strings are stripped and credential-like attributes redacted', () => {
  const attrs: Record<string, unknown> = {
    'url.full': 'https://api.example.com/oauth/callback?code=SECRET&state=abc',
    'http.target': '/api/v1/integrations/youtube/callback?code=SECRET',
    'url.query': 'code=SECRET',
    'http.request.header.authorization': ['Bearer x'],
    'avs.correlation_id': 'c1',
    'http.response.status_code': 200,
    'db.statement': 'HGETALL',
  };
  scrubAttributes(attrs);
  assert.deepEqual(attrs, {
    'url.full': 'https://api.example.com/oauth/callback',
    'http.target': '/api/v1/integrations/youtube/callback',
    'http.request.header.authorization': '[REDACTED]',
    'avs.correlation_id': 'c1',
    'http.response.status_code': 200,
    'db.statement': 'HGETALL',
  });
  assert.equal(stripQuery('/a#frag'), '/a');
});

test('the processor scrubs before handing the span to the exporter', () => {
  const seen: Record<string, unknown>[] = [];
  const inner = {
    onStart: () => undefined,
    onEnd: (s: ReadableSpan) => seen.push({ ...s.attributes }),
    forceFlush: async () => undefined,
    shutdown: async () => undefined,
  } as SpanProcessor;
  new RedactingSpanProcessor(inner).onEnd({ attributes: { 'url.full': 'https://s3/bucket/key?X-Amz-Signature=abc' } } as unknown as ReadableSpan);
  assert.deepEqual(seen, [{ 'url.full': 'https://s3/bucket/key' }]);
});
