import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import { DownloadTooLargeError, isPublicAddress, safeFetch, UnsafeUrlError } from './safe-fetch';

test('isPublicAddress refuses private, loopback, link-local, metadata and mapped forms', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::7f00:1',
    'not-an-ip',
    '',
  ])
    assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '151.101.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPublicAddress(ip), true, ip);
});

let server: http.Server;
let base = '';
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/img') return res.end(Buffer.alloc(100, 1));
    if (req.url === '/big') {
      res.writeHead(200); // no Content-Length: the cap must hold while streaming
      for (let i = 0; i < 10; i++) res.write(Buffer.alloc(100));
      return res.end();
    }
    if (req.url === '/declared-big') {
      res.writeHead(200, { 'content-length': '999999' });
      return res.end();
    }
    if (req.url === '/redirect') return res.writeHead(302, { location: '/img' }).end();
    if (req.url === '/loop') return res.writeHead(302, { location: '/loop' }).end();
    if (req.url === '/to-metadata') return res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end();
    if (req.url === '/slow') return setTimeout(() => res.end('late'), 2000);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

// The test server is on loopback, so these widen the address check; production never does.
const local = { protocols: ['http:'], addressAllowed: (ip: string) => ip === '127.0.0.1' || ip === '::1', maxBytes: 500 };

test('downloads within the limits and follows a checked redirect', async () => {
  const r = await safeFetch(`${base}/redirect`, local);
  assert.equal(r.body.length, 100);
  assert.ok(r.finalUrl.endsWith('/img'));
});

test('with the default address check, a hostname resolving to loopback is refused at connect time', async () => {
  await assert.rejects(safeFetch(`${base}/img`, { ...local, addressAllowed: undefined }), UnsafeUrlError);
});

test('literal private IPs, http by default, credentials and bad URLs are refused before any request', async () => {
  await assert.rejects(safeFetch('https://127.0.0.1/x', { maxBytes: 10 }), UnsafeUrlError);
  await assert.rejects(safeFetch('https://[::1]/x', { maxBytes: 10 }), UnsafeUrlError);
  await assert.rejects(safeFetch('https://169.254.169.254/latest/meta-data/', { maxBytes: 10 }), UnsafeUrlError);
  await assert.rejects(safeFetch('http://example.com/x', { maxBytes: 10 }), /Only https/);
  await assert.rejects(safeFetch('https://user:pw@example.com/x', { maxBytes: 10 }), /credentials/);
  await assert.rejects(safeFetch('file:///etc/passwd', { maxBytes: 10 }), UnsafeUrlError);
  await assert.rejects(safeFetch('not a url', { maxBytes: 10 }), /Invalid URL/);
});

test('a redirect to a private address is refused', async () => {
  await assert.rejects(safeFetch(`${base}/to-metadata`, local), UnsafeUrlError);
});

test('size is capped while streaming and by Content-Length', async () => {
  await assert.rejects(safeFetch(`${base}/big`, local), DownloadTooLargeError);
  await assert.rejects(safeFetch(`${base}/declared-big`, local), DownloadTooLargeError);
});

test('research mode: non-200 pages come back with their status, long pages are truncated', async () => {
  const missing = await safeFetch(`${base}/missing`, { ...local, acceptAnyStatus: true });
  assert.equal(missing.status, 404);
  const big = await safeFetch(`${base}/big`, { ...local, truncate: true, maxBytes: 250 });
  assert.equal(big.status, 200);
  assert.equal(big.body.length, 250);
  assert.equal(big.truncated, true);
});

test('redirect loops, error statuses and slow servers fail', async () => {
  await assert.rejects(safeFetch(`${base}/loop`, local), /Too many redirects/);
  await assert.rejects(safeFetch(`${base}/missing`, local), /status 404/);
  await assert.rejects(safeFetch(`${base}/slow`, { ...local, timeoutMs: 200 }), /timed out/);
});
