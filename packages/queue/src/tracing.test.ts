/** Phase 13 — trace context crosses the queue inside the payload; no SDK means no change. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import type { Job } from 'bullmq';
import { producerSpan, tracedProcessor, withTraceContext } from './tracing';

const job = (data: unknown, over: Partial<Job> = {}) => ({ id: 'j1', name: 'render', attemptsMade: 0, data, ...over }) as unknown as Job;

test('without an SDK, payloads are unchanged and processors still run', async () => {
  const payload = { schemaVersion: 1 as const, jobId: 'g1' };
  assert.deepEqual(withTraceContext(payload), payload);
  const out = await tracedProcessor('video', async (j) => `ran ${j.name}`)(job(payload));
  assert.equal(out, 'ran render');
});

test('with an SDK: producer → payload → consumer is one trace, failures are recorded', async () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] });
  const cm = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(cm);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);
  try {
    const sent: Record<string, unknown>[] = [];
    await trace.getTracer('test').startActiveSpan('POST /render', async (root) => {
      await producerSpan('video', 'render', { schemaVersion: 1, jobId: 'g1', correlationId: 'c1' }, async (p) => void sent.push({ ...p }));
      root.end();
    });
    const payload = sent[0]!;
    assert.match(String(payload.traceparent), /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/);
    assert.equal(payload.jobId, 'g1', 'original fields kept');

    await tracedProcessor('video', async () => 'ok')(job(payload));
    await assert.rejects(
      tracedProcessor('video', async () => Promise.reject(new Error('ffmpeg missing')))(job(payload, { attemptsMade: 2 })),
      /ffmpeg missing/,
    );

    const spans = exporter.getFinishedSpans();
    const byName = (n: string) => spans.filter((s) => s.name === n);
    const [root] = byName('POST /render');
    const [producer] = byName('video publish');
    const [ok, failed] = byName('video process render');
    assert.ok(root && producer && ok && failed);
    for (const s of [producer, ok, failed]) assert.equal(s.spanContext().traceId, root.spanContext().traceId, `${s.name} is in the same trace`);
    assert.equal(producer.kind, SpanKind.PRODUCER);
    assert.equal(ok.kind, SpanKind.CONSUMER);
    assert.equal(ok.parentSpanContext?.spanId, producer.spanContext().spanId, 'consumer is a child of the producer span');
    assert.equal(ok.attributes['avs.correlation_id'], 'c1');
    assert.equal(ok.attributes['avs.generation_job_id'], 'g1');
    assert.equal(failed.status.code, SpanStatusCode.ERROR);
    assert.equal(failed.attributes['avs.job.attempt'], 3);
    assert.equal(failed.events[0]?.name, 'exception');
  } finally {
    trace.disable();
    propagation.disable();
    context.disable();
  }
});
