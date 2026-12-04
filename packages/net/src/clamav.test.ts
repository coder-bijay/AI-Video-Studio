import assert from 'node:assert/strict';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import { parseClamdReply, pingClamd, ScannerUnavailableError, ScanRefusedError, scanStream } from './clamav';

/** A fake clamd: reassembles INSTREAM chunks and answers like the real one. */
let server: net.Server;
let port = 0;
const received: Buffer[] = [];
before(async () => {
  server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let body = Buffer.alloc(0);
    let started = false;
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!started) {
        if (buf.subarray(0, 6).toString() === 'zPING\0') return void sock.end('PONG\0');
        if (buf.length < 10) return;
        assert.equal(buf.subarray(0, 10).toString(), 'zINSTREAM\0');
        buf = buf.subarray(10);
        started = true;
      }
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (len === 0) {
          received.push(body);
          const text = body.toString();
          if (text.includes('SILENT')) return; // never answers
          return void sock.end(text.includes('BAD') ? 'stream: Test.Signature FOUND\0' : 'stream: OK\0');
        }
        if (buf.length < 4 + len) return;
        body = Buffer.concat([body, buf.subarray(4, 4 + len)]);
        buf = buf.subarray(4 + len);
        if (body.length > 1000) return void sock.end('INSTREAM size limit exceeded. ERROR\0');
      }
    });
    sock.on('error', () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
after(() => server.close());

const opts = () => ({ host: '127.0.0.1', port, chunkSize: 7 });

test('clean data (sent in several chunks) is OK and arrives intact', async () => {
  const data = Buffer.from('a perfectly ordinary image, honestly');
  assert.deepEqual(await scanStream(data, opts()), { clean: true });
  assert.deepEqual(received.at(-1), data);
});

test('a signature match is reported with its name; streams work too', async () => {
  async function* chunks() {
    yield Buffer.from('header ');
    yield Buffer.from('BAD payload');
  }
  assert.deepEqual(await scanStream(chunks(), opts()), { clean: false, signature: 'Test.Signature' });
});

test('size limit, timeouts and an unreachable scanner are errors (callers fail closed)', async () => {
  await assert.rejects(scanStream(Buffer.alloc(5000, 1), opts()), ScanRefusedError);
  await assert.rejects(scanStream(Buffer.from('SILENT'), { ...opts(), timeoutMs: 300 }), ScannerUnavailableError);
  const closed = net.createServer();
  await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
  const dead = (closed.address() as AddressInfo).port;
  await new Promise<void>((r) => closed.close(() => r()));
  await assert.rejects(scanStream(Buffer.from('x'), { host: '127.0.0.1', port: dead }), ScannerUnavailableError);
});

test('reply parsing accepts only an exact OK as clean', () => {
  assert.deepEqual(parseClamdReply('stream: OK\0'), { clean: true });
  assert.deepEqual(parseClamdReply('stream: Win.Test.EICAR_HDB-1 FOUND\0'), { clean: false, signature: 'Win.Test.EICAR_HDB-1' });
  for (const r of ['', 'stream: OK but not really', 'INSTREAM size limit exceeded. ERROR', 'stream: ERROR'])
    assert.throws(() => parseClamdReply(r), ScanRefusedError, r);
});

test('ping', async () => {
  assert.equal(await pingClamd(opts()), true);
  assert.equal(await pingClamd({ host: '127.0.0.1', port: 1, timeoutMs: 300 }), false);
});
