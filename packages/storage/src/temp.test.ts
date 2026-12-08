import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STALE_TEMP_MS, sweepStaleTemp } from './temp.js';

describe('sweepStaleTemp', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'uvs-sweep-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('removes only entries older than the limit, files and folders alike', async () => {
    const old = new Date(Date.now() - STALE_TEMP_MS - 60_000);
    await mkdir(join(root, 'crashed-render'));
    await writeFile(join(root, 'crashed-render', 'scene-1.mp4'), 'x');
    await utimes(join(root, 'crashed-render'), old, old);
    await writeFile(join(root, 'orphan.mp4'), 'x');
    await utimes(join(root, 'orphan.mp4'), old, old);
    await mkdir(join(root, 'running-render'));
    await writeFile(join(root, 'fresh.mp4'), 'x');

    const removed = await sweepStaleTemp(root);
    expect(removed.sort()).toEqual(['crashed-render', 'orphan.mp4']);
    expect((await readdir(root)).sort()).toEqual(['fresh.mp4', 'running-render']);
  });

  it('treats a missing folder as nothing to do', async () => {
    expect(await sweepStaleTemp(join(root, 'nope'))).toEqual([]);
  });
});
