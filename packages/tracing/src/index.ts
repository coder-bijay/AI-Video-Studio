/**
 * Phase 13 — distributed traces (OpenTelemetry, OTLP over HTTP).
 *
 * Off unless OTEL_EXPORTER_OTLP_ENDPOINT is set. Each app loads this from a `tracing.ts`
 * imported first in main.ts, so the hooks are in place before http/express/Prisma/ioredis load.
 * Trace context crosses the queues inside the versioned payload (see @avs/queue).
 *
 * Privacy: query strings are stripped from every URL attribute (OAuth codes, signed S3 URLs),
 * credential-looking attributes are redacted, and Redis spans record the command name only
 * (BullMQ payloads never reach the exporter).
 */
import type { Context } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { BatchSpanProcessor, type ReadableSpan, type Span, type SpanProcessor } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { PrismaInstrumentation } from '@prisma/instrumentation';

const URL_KEYS = ['url.full', 'http.url', 'http.target', 'url.path', 'http.route'];
const DROP_KEYS = ['url.query'];
const SECRET_KEY_RE = /(token|secret|password|apikey|api_key|authorization|cookie|signature)/i;
/** Probes and scrapes would drown real traffic. */
const IGNORED_PATHS = /^\/api\/v1\/(health|ready|ops\/metrics)\b/;

export const stripQuery = (v: string) => v.split(/[?#]/, 1)[0]!;

/** Scrubs attributes before export; wraps the real (batching) processor. */
export class RedactingSpanProcessor implements SpanProcessor {
  constructor(private readonly inner: SpanProcessor) {}

  onStart(span: Span, parentContext: Context) {
    this.inner.onStart(span, parentContext);
  }

  onEnd(span: ReadableSpan) {
    scrubAttributes(span.attributes as Record<string, unknown>);
    this.inner.onEnd(span);
  }

  forceFlush() {
    return this.inner.forceFlush();
  }

  shutdown() {
    return this.inner.shutdown();
  }
}

export function scrubAttributes(attrs: Record<string, unknown>) {
  for (const key of Object.keys(attrs)) {
    const v = attrs[key];
    if (DROP_KEYS.includes(key)) delete attrs[key];
    else if (SECRET_KEY_RE.test(key)) attrs[key] = '[REDACTED]';
    else if (URL_KEYS.includes(key) && typeof v === 'string') attrs[key] = stripQuery(v);
  }
}

export interface TracingHandle {
  enabled: boolean;
  shutdown(): Promise<void>;
}

/** Starts the SDK when an OTLP endpoint is configured; otherwise a no-op. */
export function startTracing(serviceName: string, env: NodeJS.ProcessEnv = process.env): TracingHandle {
  if (!env.OTEL_EXPORTER_OTLP_ENDPOINT && !env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) return { enabled: false, shutdown: async () => undefined };

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: env.OTEL_SERVICE_NAME || serviceName,
      [ATTR_SERVICE_VERSION]: env.APP_VERSION || '0.1.0',
    }),
    spanProcessors: [new RedactingSpanProcessor(new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }))],
    instrumentations: [
      new HttpInstrumentation({ ignoreIncomingRequestHook: (req) => IGNORED_PATHS.test(req.url ?? '') }),
      new ExpressInstrumentation(),
      new NestInstrumentation(),
      new UndiciInstrumentation(),
      new IORedisInstrumentation({ dbStatementSerializer: (cmd) => cmd }),
      new PrismaInstrumentation(),
    ],
  });
  sdk.start();
  const shutdown = () => sdk.shutdown().catch(() => undefined);
  // Flush on the way out. Workers have their own handler (waits for active jobs, then exits);
  // where nothing else handles the signal, re-raise it so the default termination still happens.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void shutdown().then(() => {
        if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
      });
    });
  }
  return { enabled: true, shutdown };
}
