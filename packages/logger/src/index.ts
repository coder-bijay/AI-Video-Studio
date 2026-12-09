import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';

export type { Logger };

/** Keys whose values must never reach logs (PRD §15). Matched at top level and one level deep. */
export const REDACTED_KEYS = [
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'apiKey',
  'secret',
  'clientSecret',
  'authorization',
  'cookie',
  'set-cookie',
  'encryptionKey',
] as const;

const redactPaths = REDACTED_KEYS.flatMap((k) => [k, `*.${k}`, `req.headers.${k}`, `headers.${k}`]);

export interface CreateLoggerOptions {
  service: string;
  level?: string;
  pretty?: boolean;
  /** Override output stream (tests). */
  destination?: DestinationStream;
}

export function createLogger({
  service,
  level = 'info',
  pretty = false,
  destination,
}: CreateLoggerOptions): Logger {
  const options: LoggerOptions = {
    level,
    base: { service },
    redact: { paths: redactPaths, censor: '[REDACTED]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(pretty && !destination
      ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
      : {}),
  };
  return destination ? pino(options, destination) : pino(options);
}

/** Child logger carrying correlation IDs (requestId, jobId, projectId, contentItemId). */
export function withContext(logger: Logger, ctx: Record<string, string | undefined>): Logger {
  const clean = Object.fromEntries(Object.entries(ctx).filter(([, v]) => v !== undefined));
  return logger.child(clean);
}
