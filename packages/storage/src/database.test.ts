import { describe, expect, it } from 'vitest';
import {
  type FileStore,
  FILES_ROUTE,
  ObjectStorage,
  sha256,
  signFileLink,
  verifyFileLink,
} from './index.js';

function memoryStore(): FileStore & {
  files: Map<string, { data: Uint8Array; contentType: string; sha256: string }>;
} {
  const files = new Map<string, { data: Uint8Array; contentType: string; sha256: string }>();
  return {
    files,
    put: (k, data, contentType, sum) => (
      files.set(k, { data, contentType, sha256: sum }),
      Promise.resolve()
    ),
    get: (k) => Promise.resolve(files.get(k) ?? null),
    head: (k) => {
      const f = files.get(k);
      return Promise.resolve(
        f ? { size: f.data.length, contentType: f.contentType, sha256: f.sha256 } : null,
      );
    },
    delete: (k) => (files.delete(k), Promise.resolve()),
    ping: () => Promise.resolve(true),
  };
}

const SECRET = 'x'.repeat(40);

describe('database storage (no bucket)', () => {
  it('keeps files in the store and reads them back', async () => {
    const store = memoryStore();
    const s = new ObjectStorage({
      region: 'auto',
      database: { store, signingSecret: SECRET, publicBaseUrl: 'https://api.example/' },
    });
    expect(s.mode).toBe('database');
    expect(s.configured).toBe(true);
    const bytes = new TextEncoder().encode('hello video');
    const { checksum } = await s.put('owners/o/a.mp4', bytes, 'video/mp4');
    expect(checksum).toBe(sha256(bytes));
    expect(await s.head('owners/o/a.mp4')).toEqual({ size: 11, contentType: 'video/mp4' });
    expect(new TextDecoder().decode(await s.getBytes('owners/o/a.mp4'))).toBe('hello video');
    expect(new TextDecoder().decode(await s.getRange('owners/o/a.mp4', 5))).toBe('hello');
    expect(await s.sha256('owners/o/a.mp4')).toBe(checksum);
    expect(await s.isHealthy()).toBe(true);
    await s.ensureBucket();
    await s.delete('owners/o/a.mp4');
    expect(await s.head('owners/o/a.mp4')).toBeNull();
  });

  it('hands out signed links to the API that only work for their method, until they expire', async () => {
    const s = new ObjectStorage({
      region: 'auto',
      database: {
        store: memoryStore(),
        signingSecret: SECRET,
        publicBaseUrl: 'https://api.example/',
      },
    });
    const get = await s.presignDownload('owners/o/a.mp4', 600, 'My "video".mp4');
    expect(get.startsWith(`https://api.example${FILES_ROUTE}`)).toBe(true);
    const token = get.slice(`https://api.example${FILES_ROUTE}`.length);
    expect(s.verifyLink(token, 'GET')).toMatchObject({ k: 'owners/o/a.mp4', fn: 'My "video".mp4' });
    expect(s.verifyLink(token, 'HEAD')).not.toBeNull();
    expect(s.verifyLink(token, 'PUT')).toBeNull();
    const put = await s.presignUpload('owners/o/b.png', 'image/png', 900);
    const ptoken = put.split(FILES_ROUTE)[1] ?? '';
    expect(s.verifyLink(ptoken, 'PUT')).toMatchObject({ k: 'owners/o/b.png', ct: 'image/png' });
    expect(get).not.toContain(SECRET);
  });

  it('rejects forged, altered and expired links', () => {
    const now = 1_000_000;
    const token = signFileLink({ k: 'owners/o/a.mp4', m: 'GET', e: now + 60 }, SECRET);
    expect(verifyFileLink(token, 'GET', SECRET, now)).not.toBeNull();
    expect(verifyFileLink(token, 'GET', SECRET, now + 61)).toBeNull();
    expect(verifyFileLink(token, 'GET', 'y'.repeat(40), now)).toBeNull();
    const [body, sig] = token.split('.');
    const other = Buffer.from(
      JSON.stringify({ k: 'owners/x/b.mp4', m: 'GET', e: now + 60 }),
    ).toString('base64url');
    expect(verifyFileLink(`${other}.${sig ?? ''}`, 'GET', SECRET, now)).toBeNull();
    expect(verifyFileLink(body ?? '', 'GET', SECRET, now)).toBeNull();
  });

  it('keeps serving files saved in the database after a bucket is set up', async () => {
    const store = memoryStore();
    await store.put('owners/o/old.mp4', new Uint8Array([1, 2, 3]), 'video/mp4', 'abc');
    const s = new ObjectStorage({
      region: 'us-east-1',
      bucket: 'b',
      accessKeyId: 'AK',
      secretAccessKey: 'SK',
      database: { store, signingSecret: SECRET, publicBaseUrl: 'https://api.example' },
    });
    expect(s.servesFileLinks).toBe(true);
    expect(await s.presignDownload('owners/o/old.mp4')).toContain(FILES_ROUTE);
    expect(await s.head('owners/o/old.mp4')).toEqual({ size: 3, contentType: 'video/mp4' });
    expect(await s.getRange('owners/o/old.mp4', 2)).toEqual(new Uint8Array([1, 2]));
    expect(await s.sha256('owners/o/old.mp4')).toBe('abc');
  });

  it('prefers a bucket when one is set up, and says when neither is', async () => {
    const s3 = new ObjectStorage({
      region: 'us-east-1',
      bucket: 'b',
      accessKeyId: 'AK',
      secretAccessKey: 'SK',
      database: {
        store: memoryStore(),
        signingSecret: SECRET,
        publicBaseUrl: 'https://api.example',
      },
    });
    expect(s3.mode).toBe('s3');
    expect(await s3.presignDownload('k')).not.toContain(FILES_ROUTE);
    const none = new ObjectStorage({ region: 'us-east-1' });
    expect(none.mode).toBe('none');
    expect(none.configured).toBe(false);
  });
});
