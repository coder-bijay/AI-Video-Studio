import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Leftovers older than this are from a crashed or killed job; live jobs touch their files far more often. */
export const STALE_TEMP_MS = 6 * 60 * 60 * 1000;

/**
 * Removes direct children of `dir` (files or folders) not modified for `maxAgeMs` (P14-QA-03).
 * Workers delete their own temp files when a job ends; this catches what a crash left behind.
 * A missing `dir` is fine. Returns the names removed.
 */
export async function sweepStaleTemp(
  dir: string,
  maxAgeMs = STALE_TEMP_MS,
  now = Date.now(),
): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    const path = join(dir, name);
    try {
      const s = await stat(path);
      if (now - s.mtimeMs < maxAgeMs) continue;
      await rm(path, { recursive: true, force: true });
      removed.push(name);
    } catch {
      // Gone already, or in use by another process: leave it for the next sweep.
    }
  }
  return removed;
}

/** Sweeps now and then every `intervalMs`; the timer never keeps the process alive. */
export function scheduleTempSweep(
  dir: string,
  onSwept: (removed: string[]) => void,
  intervalMs = 60 * 60 * 1000,
  maxAgeMs = STALE_TEMP_MS,
): () => void {
  const run = () =>
    void sweepStaleTemp(dir, maxAgeMs).then((removed) => {
      if (removed.length) onSwept(removed);
    });
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
