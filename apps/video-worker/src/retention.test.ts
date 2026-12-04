import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runRetention, type RetentionPolicy, type RetentionStore } from './retention';

const NOW = new Date('2026-12-04T12:00:00Z');
const HOUR = 3_600_000;
const policy = (over: Partial<RetentionPolicy> = {}): RetentionPolicy => ({
  enabled: true,
  unconfirmedUploadHours: 24,
  unapprovedRenderDays: 90,
  tempDirHours: 24,
  tempDir: '/tmp/avs',
  usageEventDays: 400,
  ...over,
});

function fakeStore(over: Partial<RetentionStore> = {}) {
  const calls: string[] = [];
  const cutoffs: Record<string, Date> = {};
  const store: RetentionStore = {
    async staleUploads(before) {
      cutoffs.uploads = before;
      return [
        { id: 'u1', storageKey: 'k/u1' },
        { id: 'u2', storageKey: 'k/u2' },
      ];
    },
    async deleteUpload(id) {
      calls.push(`deleteUpload:${id}`);
      return id !== 'u2'; // u2 was confirmed in the meantime
    },
    async purgeableRenders(before) {
      cutoffs.renders = before;
      return [{ id: 'v1', storageKey: 'k/v1.mp4' }];
    },
    async markRenderPurged(id, at) {
      calls.push(`markRenderPurged:${id}:${at.toISOString()}`);
      return true;
    },
    async oauthStates(before, dryRun) {
      cutoffs.oauth = before;
      calls.push(`oauth:${dryRun}`);
      return 3;
    },
    async sessions(before, dryRun) {
      cutoffs.sessions = before;
      calls.push(`sessions:${dryRun}`);
      return 5;
    },
    async usageEvents(before, dryRun) {
      cutoffs.usage = before;
      calls.push(`usage:${dryRun}`);
      return 7;
    },
    ...over,
  };
  return { store, calls, cutoffs };
}

function fakeFs(entries: Record<string, { dir: boolean; ageHours: number }>) {
  const removed: string[] = [];
  return {
    removed,
    fs: {
      readdir: async () => Object.keys(entries),
      stat: async (p: string) => {
        const e = entries[p.split('/').pop()!]!;
        return { isDirectory: () => e.dir, mtimeMs: NOW.getTime() - e.ageHours * HOUR };
      },
      rm: async (p: string) => void removed.push(p),
    } as never,
  };
}

test('enabled sweep deletes rows first, then objects, and only what the store confirms', async () => {
  const { store, calls, cutoffs } = fakeStore();
  const deleted: string[] = [];
  const { fs, removed } = fakeFs({
    'render-abc': { dir: true, ageHours: 30 },
    'render-new': { dir: true, ageHours: 1 },
    'other-dir': { dir: true, ageHours: 99 },
    'render-file': { dir: false, ageHours: 99 },
  });
  const r = await runRetention(policy(), { store, now: () => NOW, fs, deleteObject: async (k) => void deleted.push(k) });

  assert.deepEqual(r, { dryRun: false, unconfirmedUploads: 1, purgedRenders: 1, oauthStates: 3, sessions: 5, usageEvents: 7, tempDirs: 1, errors: [] });
  assert.deepEqual(deleted, ['k/u1', 'k/v1.mp4'], 'u2 kept its object because its row was not deleted');
  assert.ok(calls.indexOf('deleteUpload:u1') >= 0);
  assert.deepEqual(removed, ['/tmp/avs/render-abc'], 'only old render-* directories');
  assert.equal(cutoffs.uploads!.toISOString(), '2026-12-03T12:00:00.000Z');
  assert.equal(cutoffs.renders!.toISOString(), '2026-09-05T12:00:00.000Z');
  assert.equal(cutoffs.oauth!.toISOString(), '2026-12-03T12:00:00.000Z');
  assert.equal(cutoffs.sessions!.toISOString(), '2026-11-04T12:00:00.000Z');
  assert.equal(cutoffs.usage!.toISOString(), '2025-10-30T12:00:00.000Z', 'usage events keep 400 days');
});

test('dry run (the default) counts but changes nothing', async () => {
  const { store, calls } = fakeStore();
  const deleted: string[] = [];
  const { fs, removed } = fakeFs({ 'render-old': { dir: true, ageHours: 48 } });
  const r = await runRetention(policy({ enabled: false }), { store, now: () => NOW, fs, deleteObject: async (k) => void deleted.push(k) });
  assert.equal(r.dryRun, true);
  assert.equal(r.unconfirmedUploads, 2);
  assert.equal(r.purgedRenders, 1);
  assert.equal(r.tempDirs, 1);
  assert.deepEqual(deleted, []);
  assert.deepEqual(removed, []);
  assert.deepEqual(calls, ['oauth:true', 'sessions:true', 'usage:true'], 'no row-level deletes, and bulk steps run in count mode');
});

test('a failed object delete is reported with its key and does not stop the sweep', async () => {
  const { store } = fakeStore();
  const { fs } = fakeFs({});
  const r = await runRetention(policy(), {
    store,
    now: () => NOW,
    fs,
    deleteObject: async (k) => {
      if (k === 'k/u1') throw new Error('S3 timeout');
    },
  });
  assert.equal(r.unconfirmedUploads, 1);
  assert.equal(r.purgedRenders, 1, 'later steps still ran');
  assert.deepEqual(r.errors, ['orphaned object k/u1: S3 timeout']);
});

test('one failing step does not block the others', async () => {
  const { store } = fakeStore({ purgeableRenders: async () => Promise.reject(new Error('db down')) });
  const r = await runRetention(policy(), { store, now: () => NOW, fs: fakeFs({}).fs, deleteObject: async () => undefined });
  assert.equal(r.unconfirmedUploads, 1);
  assert.equal(r.sessions, 5);
  assert.deepEqual(r.errors, ['renders: db down']);
});

test('a revision approved between listing and purging is left alone', async () => {
  const { store } = fakeStore({ markRenderPurged: async () => false });
  const deleted: string[] = [];
  const r = await runRetention(policy(), { store, now: () => NOW, fs: fakeFs({}).fs, deleteObject: async (k) => void deleted.push(k) });
  assert.equal(r.purgedRenders, 0);
  assert.ok(!deleted.includes('k/v1.mp4'));
});

test('a missing temp directory is not an error', async () => {
  const { store } = fakeStore();
  const missing = Object.assign(new Error('nope'), { code: 'ENOENT' });
  const fs = { readdir: async () => Promise.reject(missing), stat: async () => ({}), rm: async () => undefined } as never;
  const r = await runRetention(policy(), { store, now: () => NOW, fs, deleteObject: async () => undefined });
  assert.deepEqual(r.errors, []);
  assert.equal(r.tempDirs, 0);
});
