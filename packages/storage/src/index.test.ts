import { describe, expect, it } from 'vitest';
import { buildObjectKey, ObjectStorage, sha256, StorageNotConfiguredError } from './index.js';

describe('storage helpers', () => {
  it('hashes deterministically', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('builds owner-scoped keys', () => {
    const key = buildObjectKey({ ownerId: 'o1', projectId: 'p1', kind: 'image', extension: 'PNG' });
    expect(key).toMatch(/^owners\/o1\/projects\/p1\/image\/[0-9a-f-]{36}\.png$/);
  });
  it('rejects path traversal', () => {
    expect(() => buildObjectKey({ ownerId: '../x', kind: 'image' })).toThrow();
  });
});

describe('signed URLs', () => {
  const cfg = { region: 'us-east-1', bucket: 'b', accessKeyId: 'AK', secretAccessKey: 'SK' };
  it('signs for the public endpoint and keeps the secret out of the URL', async () => {
    const s = new ObjectStorage({
      ...cfg,
      endpoint: 'http://minio:9000',
      publicEndpoint: 'http://localhost:9000',
    });
    const put = await s.presignUpload('owners/o/x.png', 'image/png', 900);
    expect(put.startsWith('http://localhost:9000/b/owners/o/x.png?')).toBe(true);
    expect(put).toContain('X-Amz-Expires=900');
    expect(put).not.toContain('SK');
    const get = await s.presignDownload('owners/o/x.png', 600, 'my "file".png');
    expect(get).toContain('X-Amz-Expires=600');
    expect(decodeURIComponent(get)).toContain('attachment; filename="my _file_.png"');
  });
  it('uses the service endpoint when no public one is set', async () => {
    const s = new ObjectStorage({ ...cfg, endpoint: 'http://localhost:9000' });
    expect((await s.presignDownload('k')).startsWith('http://localhost:9000/b/k?')).toBe(true);
  });
});

describe('storage that is not set up yet', () => {
  const s = new ObjectStorage({ region: 'auto' });
  it('reports itself unconfigured and unhealthy', async () => {
    expect(s.configured).toBe(false);
    expect(await s.isHealthy()).toBe(false);
  });
  it('refuses every call with a safe message', async () => {
    expect(() => s.presignUpload('k', 'image/png')).toThrow(StorageNotConfiguredError);
    await expect(s.getBytes('k')).rejects.toThrow(/not set up yet/);
  });
});
