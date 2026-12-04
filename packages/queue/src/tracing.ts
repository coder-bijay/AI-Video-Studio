/**
 * Trace context across BullMQ (Phase 13). The producer injects W3C `traceparent`/`tracestate`
 * into the payload; the worker continues that trace in a consumer span. With no OTel SDK
 * running every call here is a cheap no-op and payloads stay unchanged.
 */
import { context, propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace, type Attributes } from '@opentelemetry/api';
import type { Job, Processor } from 'bullmq';

const tracer = () => trace.getTracer('@avs/queue');

export interface TraceCarrier {
  traceparent?: string;
  tracestate?: string;
}

/** Adds the active trace context (if any) to a payload. Payload stays schemaVersion 1: both fields are optional. */
export function withTraceContext<T extends object>(payload: T): T & TraceCarrier {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  if (!carrier.traceparent) return payload;
  return { ...payload, traceparent: carrier.traceparent, ...(carrier.tracestate ? { tracestate: carrier.tracestate } : {}) };
}

/** Runs `add` inside a producer span, with that span's context injected into the payload. */
export function producerSpan<T extends object, R>(queue: string, jobName: string, payload: T, add: (p: T & TraceCarrier) => Promise<R>): Promise<R> {
  return tracer().startActiveSpan(
    `${queue} publish`,
    {
      kind: SpanKind.PRODUCER,
      attributes: { 'messaging.system': 'bullmq', 'messaging.destination.name': queue, 'messaging.operation.type': 'send', 'avs.job.name': jobName },
    },
    async (span) => {
      try {
        return await add(withTraceContext(payload));
      } catch (e) {
        span.recordException(e as Error);
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw e;
      } finally {
        span.end();
      }
    },
  );
}

function carrierOf(data: unknown): Record<string, string> {
  const d = (data ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  if (typeof d.traceparent === 'string') out.traceparent = d.traceparent;
  if (typeof d.tracestate === 'string') out.tracestate = d.tracestate;
  return out;
}

/** Wraps a processor so each job runs in a consumer span that continues the producer's trace. */
export function tracedProcessor(queue: string, processor: Processor): Processor {
  return (job: Job, token?: string) => {
    const parent = propagation.extract(ROOT_CONTEXT, carrierOf(job.data));
    const data = (job.data ?? {}) as Record<string, unknown>;
    const attributes: Attributes = {
      'messaging.system': 'bullmq',
      'messaging.destination.name': queue,
      'messaging.operation.type': 'process',
      'messaging.message.id': job.id ?? '',
      'avs.job.name': job.name,
      'avs.job.attempt': job.attemptsMade + 1,
    };
    if (typeof data.correlationId === 'string') attributes['avs.correlation_id'] = data.correlationId;
    if (typeof data.jobId === 'string') attributes['avs.generation_job_id'] = data.jobId;
    return tracer().startActiveSpan(`${queue} process ${job.name}`, { kind: SpanKind.CONSUMER, attributes }, parent, async (span) => {
      try {
        return await processor(job, token);
      } catch (e) {
        span.recordException(e as Error);
        span.setStatus({ code: SpanStatusCode.ERROR, message: (e as Error).message?.slice(0, 200) });
        throw e;
      } finally {
        span.end();
      }
    });
  };
}
