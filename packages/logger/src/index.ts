type Level = 'debug' | 'info' | 'warn' | 'error';

const SECRET_KEYS = /(token|secret|password|apikey|api_key|authorization|cookie)/i;

/** Recursively redact anything that looks like a credential before logging. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEYS.test(k) ? '[REDACTED]' : redact(v, depth + 1);
  }
  return out;
}

export interface Logger {
  debug(msg: string, ctx?: Record<string, unknown>): void;
  info(msg: string, ctx?: Record<string, unknown>): void;
  warn(msg: string, ctx?: Record<string, unknown>): void;
  error(msg: string, ctx?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

export function createLogger(service: string, bindings: Record<string, unknown> = {}): Logger {
  const write = (level: Level, msg: string, ctx?: Record<string, unknown>) => {
    const line = JSON.stringify({
      time: new Date().toISOString(),
      level,
      service,
      msg,
      ...(redact({ ...bindings, ...ctx }) as object),
    });
    (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
  };
  return {
    debug: (m, c) => process.env.LOG_LEVEL === 'debug' && write('debug', m, c),
    info: (m, c) => write('info', m, c),
    warn: (m, c) => write('warn', m, c),
    error: (m, c) => write('error', m, c),
    child: (b) => createLogger(service, { ...bindings, ...b }),
  };
}
export * from './metrics';
