import { MockAgent } from 'undici';
import { describe, expect, it } from 'vitest';
import { isPublicIp } from './ip.js';
import { safeFetch } from './safe-fetch.js';
import { normalizeUrl, parsePublicUrl, siteOf, urlFingerprint } from './url.js';

describe('isPublicIp', () => {
  it.each(['8.8.8.8', '93.184.216.34', '2606:4700::1111'])('allows %s', (ip) => {
    expect(isPublicIp(ip)).toBe(true);
  });
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isPublicIp(ip)).toBe(false);
  });
});

describe('URL rules', () => {
  it.each([
    'file:///etc/passwd',
    'ftp://example.com/x',
    'gopher://example.com',
    'http://user:pw@example.com/',
    'http://example.com:8080/',
    'http://localhost/',
    'http://metadata.google.internal/',
    'http://printer.local/',
    'http://intranet/',
    'not a url',
  ])('rejects %s', (u) => {
    expect(() => parsePublicUrl(u)).toThrow();
  });

  it('normalises for de-duplication', () => {
    const a = 'https://www.Example.com/a/b/?utm_source=x&b=2&a=1#section';
    const b = 'http://example.com/a/b?a=1&b=2&fbclid=123';
    expect(normalizeUrl(a)).toBe('example.com/a/b?a=1&b=2');
    expect(urlFingerprint(a)).toBe(urlFingerprint(b));
    expect(urlFingerprint(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('groups subdomains by site', () => {
    expect(siteOf('https://en.wikipedia.org/wiki/Cat')).toBe('wikipedia.org');
    expect(siteOf('https://www.bbc.co.uk/news')).toBe('bbc.co.uk');
  });
});

const PUBLIC = () => Promise.resolve(['93.184.216.34']);

function agent() {
  const a = new MockAgent();
  a.disableNetConnect();
  return a;
}

describe('safeFetch', () => {
  it('fetches public pages and records the redirect chain', async () => {
    const a = agent();
    a.get('https://example.com')
      .intercept({ path: '/old' })
      .reply(301, '', { headers: { location: '/new' } });
    a.get('https://example.com')
      .intercept({ path: '/new' })
      .reply(200, '<title>Hi</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const page = await safeFetch('https://example.com/old', { resolve: PUBLIC, dispatcher: a });
    expect(page).toMatchObject({
      status: 200,
      finalUrl: 'https://example.com/new',
      body: '<title>Hi</title>',
    });
    expect(page.redirects).toEqual(['https://example.com/old', 'https://example.com/new']);
  });

  it('refuses hosts that resolve to private addresses, even partly (DNS rebinding)', async () => {
    await expect(
      safeFetch('https://evil.example/', { resolve: () => Promise.resolve(['10.0.0.5']) }),
    ).rejects.toThrow('private or reserved');
    await expect(
      safeFetch('https://evil.example/', {
        resolve: () => Promise.resolve(['93.184.216.34', '127.0.0.1']),
      }),
    ).rejects.toThrow('private or reserved');
    await expect(
      safeFetch('https://evil.example/', { resolve: () => Promise.resolve(['169.254.169.254']) }),
    ).rejects.toThrow('private or reserved');
  });

  it('re-validates every redirect hop', async () => {
    const a = agent();
    a.get('https://example.com')
      .intercept({ path: '/' })
      .reply(302, '', { headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
    const resolve = (h: string) =>
      Promise.resolve(h === 'example.com' ? ['93.184.216.34'] : ['169.254.169.254']);
    await expect(safeFetch('https://example.com/', { resolve, dispatcher: a })).rejects.toThrow();

    const b = agent();
    b.get('https://example.com')
      .intercept({ path: '/' })
      .reply(302, '', { headers: { location: 'http://localhost/admin' } });
    await expect(
      safeFetch('https://example.com/', { resolve: PUBLIC, dispatcher: b }),
    ).rejects.toThrow('Internal host');
  });

  it('limits redirects, content types and status codes', async () => {
    const a = agent();
    a.get('https://example.com')
      .intercept({ path: '/loop' })
      .reply(302, '', { headers: { location: '/loop' } })
      .persist();
    await expect(
      safeFetch('https://example.com/loop', { resolve: PUBLIC, dispatcher: a }),
    ).rejects.toThrow('Too many redirects');
    const b = agent();
    b.get('https://example.com')
      .intercept({ path: '/f.zip' })
      .reply(200, 'PK', { headers: { 'content-type': 'application/zip' } });
    await expect(
      safeFetch('https://example.com/f.zip', { resolve: PUBLIC, dispatcher: b }),
    ).rejects.toThrow('Unsupported content type');
    const c = agent();
    c.get('https://example.com')
      .intercept({ path: '/gone' })
      .reply(404, 'nope', { headers: { 'content-type': 'text/html' } });
    await expect(
      safeFetch('https://example.com/gone', { resolve: PUBLIC, dispatcher: c }),
    ).rejects.toMatchObject({
      status: 404,
    });
  });

  it('caps the body size', async () => {
    const a = agent();
    a.get('https://example.com')
      .intercept({ path: '/big' })
      .reply(200, 'x'.repeat(5000), { headers: { 'content-type': 'text/plain' } });
    const page = await safeFetch('https://example.com/big', {
      resolve: PUBLIC,
      dispatcher: a,
      maxBytes: 1000,
    });
    expect(page.body.length).toBeLessThanOrEqual(1000);
  });
});
