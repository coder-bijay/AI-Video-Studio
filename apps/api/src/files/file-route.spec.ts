import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { FILES_ROUTE, type FileStore, ObjectStorage } from '@uvs/storage';
import { fileRoute, parseRange } from './file-route.js';

const SECRET = 's'.repeat(40);

function setup() {
  const files = new Map<string, { data: Uint8Array; contentType: string; sha256: string }>();
  const store: FileStore = {
    put: (k, data, contentType, sha256) => (
      files.set(k, { data, contentType, sha256 }),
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
  const storage = new ObjectStorage({
    region: 'auto',
    database: { store, signingSecret: SECRET, publicBaseUrl: 'http://x' },
  });
  const app = express();
  app.use(FILES_ROUTE, fileRoute(storage));
  const path = (url: string) => url.slice('http://x'.length);
  return { app, storage, files, path };
}

describe('database file links', () => {
  it('uploads with a PUT link and serves the file, with byte ranges, through a GET link', async () => {
    const { app, storage, path } = setup();
    const put = path(await storage.presignUpload('owners/o/v.mp4', 'video/mp4'));
    await request(app)
      .put(put)
      .set('content-type', 'video/mp4')
      .send(Buffer.from('0123456789'))
      .expect(200);
    const get = path(await storage.presignDownload('owners/o/v.mp4', 600, 'clip.mp4'));
    const whole = await request(app).get(get).buffer(true).expect(200);
    expect(whole.headers['content-type']).toBe('video/mp4');
    expect(whole.headers['content-disposition']).toBe('attachment; filename="clip.mp4"');
    expect(whole.headers['access-control-allow-origin']).toBe('*');
    expect(Buffer.from(whole.body as Buffer).toString()).toBe('0123456789');
    const part = await request(app).get(get).set('range', 'bytes=2-4').buffer(true).expect(206);
    expect(part.headers['content-range']).toBe('bytes 2-4/10');
    expect(Buffer.from(part.body as Buffer).toString()).toBe('234');
    await request(app).get(get).set('range', 'bytes=50-').expect(416);
  });

  it('refuses a link used for the wrong method, a wrong type, or a forged token', async () => {
    const { app, storage, path } = setup();
    const put = path(await storage.presignUpload('owners/o/a.png', 'image/png'));
    await request(app).get(put).expect(403);
    await request(app).put(put).set('content-type', 'text/html').send('<b>x</b>').expect(400);
    await request(app).get(`${FILES_ROUTE}abc.def`).expect(403);
    const get = path(await storage.presignDownload('owners/o/none.png'));
    await request(app).get(get).expect(404);
  });

  it('reads ranges like S3 does', () => {
    expect(parseRange('bytes=0-', 10)).toEqual([0, 9]);
    expect(parseRange('bytes=-3', 10)).toEqual([7, 9]);
    expect(parseRange('bytes=5-100', 10)).toEqual([5, 9]);
    expect(parseRange('bytes=10-', 10)).toBeNull();
    expect(parseRange(undefined, 10)).toBeNull();
  });
});
