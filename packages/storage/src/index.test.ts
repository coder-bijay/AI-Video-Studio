/** Owner-prefix deletion: refuses anything but an owner id, pages through listings, surfaces failures. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { ObjectStorage } from './index';

const OWNER = 'cmx8d35pe0001rdqf9b7b0k6k';

function storageWith(send: (cmd: unknown) => Promise<unknown>) {
  const s = new ObjectStorage({ endpoint: 'http://localhost:9', region: 'us-east-1', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's' });
  Object.assign(s as unknown as { s3: { send: typeof send } }, { s3: { send } });
  return s;
}

test('refuses prefixes that are not an owner id', async () => {
  const s = storageWith(async () => assert.fail('must not reach S3'));
  for (const bad of ['', '/', '..', 'a/b', '*', OWNER + '/', 'short']) {
    await assert.rejects(s.deleteOwnerPrefix(bad), /not an owner id/, JSON.stringify(bad));
  }
});

test('lists under "<owner>/" page by page and deletes only those keys', async () => {
  const deleted: string[] = [];
  const prefixes: string[] = [];
  const s = storageWith(async (cmd) => {
    if (cmd instanceof ListObjectsV2Command) {
      prefixes.push(cmd.input.Prefix!);
      return cmd.input.ContinuationToken
        ? { Contents: [{ Key: `${OWNER}/p/3.mp4` }], IsTruncated: false }
        : { Contents: [{ Key: `${OWNER}/p/1.png` }, { Key: `${OWNER}/p/2.mp3` }, { Key: 'someone-else/x' }], IsTruncated: true, NextContinuationToken: 't' };
    }
    if (cmd instanceof DeleteObjectsCommand) {
      deleted.push(...cmd.input.Delete!.Objects!.map((o) => o.Key!));
      return {};
    }
    throw new Error('unexpected command');
  });
  assert.equal(await s.deleteOwnerPrefix(OWNER), 3);
  assert.deepEqual(prefixes, [`${OWNER}/`, `${OWNER}/`]);
  assert.deepEqual(deleted, [`${OWNER}/p/1.png`, `${OWNER}/p/2.mp3`, `${OWNER}/p/3.mp4`], 'a key outside the prefix is never deleted');
});

test('an empty prefix deletes nothing; per-object errors fail the call', async () => {
  assert.equal(await storageWith(async () => ({ Contents: [], IsTruncated: false })).deleteOwnerPrefix(OWNER), 0);
  const s = storageWith(async (cmd) =>
    cmd instanceof ListObjectsV2Command ? { Contents: [{ Key: `${OWNER}/a` }], IsTruncated: false } : { Errors: [{ Key: `${OWNER}/a`, Code: 'AccessDenied' }] },
  );
  await assert.rejects(s.deleteOwnerPrefix(OWNER), /Could not delete 1 object/);
});

test('browser URLs are signed for the public endpoint; internal URLs use the service endpoint', async () => {
  const s = new ObjectStorage({
    endpoint: 'http://minio:9000',
    publicEndpoint: 'https://files.example.com',
    region: 'us-east-1',
    bucket: 'b',
    accessKeyId: 'k',
    secretAccessKey: 's',
  });
  assert.equal(new URL(await s.uploadUrl('o/p/x.png', 'image/png')).origin, 'https://files.example.com');
  assert.equal(new URL(await s.downloadUrl('o/p/x.png')).origin, 'https://files.example.com');
  assert.equal(new URL(await s.internalDownloadUrl('o/p/x.png')).origin, 'http://minio:9000');
  const same = new ObjectStorage({ endpoint: 'http://localhost:9000', region: 'us-east-1', bucket: 'b', accessKeyId: 'k', secretAccessKey: 's' });
  assert.equal(new URL(await same.downloadUrl('o/p/x.png')).origin, 'http://localhost:9000');
});

test('a download filename becomes a signed attachment disposition with a safe ASCII name', async () => {
  const s = new ObjectStorage({ endpoint: 'http://localhost:9000', region: 'us-east-1', bucket: 'b', accessKeyId: 'k', secretAccessKey: 's' });
  const url = new URL(await s.downloadUrl('o/p/v.mp4', 900, { filename: 'cats "purr"\r\n.mp4' }));
  assert.equal(url.searchParams.get('response-content-disposition'), 'attachment; filename="cats-purr-.mp4"; filename*=UTF-8\'\'cats%20-purr-.mp4');
  assert.equal(new URL(await s.downloadUrl('o/p/v.mp4')).searchParams.get('response-content-disposition'), null);
});

test('deleteKeys removes only keys under the owner prefix, in batches, and surfaces errors', async () => {
  const s0 = storageWith(async () => assert.fail('must not reach S3'));
  await assert.rejects(s0.deleteKeys(OWNER, [`${OWNER}/p/a.mp4`, 'someone-else/p/b.mp4']), /outside the owner's prefix/);
  await assert.rejects(s0.deleteKeys(OWNER, [`${OWNER}/../x`]), /outside the owner's prefix/);
  await assert.rejects(s0.deleteKeys('bad', []), /not an owner id/);

  const batches: number[] = [];
  const s = storageWith(async (cmd) => {
    assert.ok(cmd instanceof DeleteObjectsCommand);
    batches.push(cmd.input.Delete!.Objects!.length);
    return {};
  });
  const keys = Array.from({ length: 1500 }, (_, i) => `${OWNER}/p/${i}.png`);
  assert.equal(await s.deleteKeys(OWNER, [...keys, keys[0]!]), 1500, 'duplicates count once');
  assert.deepEqual(batches, [1000, 500]);
  assert.equal(await s.deleteKeys(OWNER, []), 0);

  const failing = storageWith(async () => ({ Errors: [{ Key: `${OWNER}/p/a`, Code: 'AccessDenied' }] }));
  await assert.rejects(failing.deleteKeys(OWNER, [`${OWNER}/p/a`]), /Could not delete 1 file/);
});

test('download names in any script keep the full name (filename*) with an ASCII fallback', async () => {
  const { attachmentDisposition } = await import('./index');
  assert.equal(attachmentDisposition('why-cats-purr-rev3-20261207-1a2b3c4d.mp4'), 'attachment; filename="why-cats-purr-rev3-20261207-1a2b3c4d.mp4"');
  assert.equal(
    attachmentDisposition('बिरालो-rev1-20261207-ab12cd34.mp4'),
    `attachment; filename="video-rev1-20261207-ab12cd34.mp4"; filename*=UTF-8''${encodeURIComponent('बिरालो-rev1-20261207-ab12cd34.mp4')}`,
  );
});
