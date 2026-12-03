import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, withContext } from './index.js';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { stream, text: () => lines.join('') };
}

describe('createLogger', () => {
  it('redacts sensitive keys at top level and nested', () => {
    const { stream, text } = capture();
    const log = createLogger({ service: 'test', destination: stream });
    log.info({ accessToken: 'abc', provider: { apiKey: 'xyz' }, ok: 'visible' }, 'msg');
    expect(text()).not.toContain('abc');
    expect(text()).not.toContain('xyz');
    expect(text()).toContain('visible');
    expect(text()).toContain('"service":"test"');
  });

  it('adds correlation context and drops undefined', () => {
    const { stream, text } = capture();
    const log = withContext(createLogger({ service: 't', destination: stream }), {
      requestId: 'r1',
      jobId: undefined,
    });
    log.info('hi');
    expect(text()).toContain('"requestId":"r1"');
    expect(text()).not.toContain('jobId');
  });
});
