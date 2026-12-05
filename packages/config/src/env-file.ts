import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

let loaded: string | null | undefined;

/** The monorepo root (the folder with pnpm-workspace.yaml) above `start`, or null outside the repo (e.g. a deployed image). */
export function findRepoRoot(start: string = process.cwd()): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * The single place keys live: `<repo root>/.env`. Every app, worker and script loads it, so nothing
 * needs `set -a; . ./.env` any more. Values already in the environment win (Docker, CI and hosting
 * dashboards set real env vars), and a missing file is fine (deployed images have no .env).
 * Returns the file that was loaded, or null.
 */
export function loadRootEnv(start?: string): string | null {
  if (loaded !== undefined) return loaded;
  const root = findRepoRoot(start) ?? findRepoRoot(__dirname);
  const file = root ? join(root, '.env') : null;
  loaded = file && existsSync(file) ? file : null;
  if (loaded) process.loadEnvFile(loaded);
  return loaded;
}
