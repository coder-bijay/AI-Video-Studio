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
