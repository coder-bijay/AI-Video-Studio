#!/usr/bin/env node
/**
 * Runs before `npm run dev` / `pnpm dev` so the local stack is ready without manual steps:
 *   1. creates .env from .env.example when it is missing
 *   2. starts postgres, redis and minio in Docker and waits until they are healthy
 *   3. applies pending Prisma migrations (non-interactive `migrate deploy`)
 *   0. first, links workspace packages / installs dependencies when they are out of date
 * Prisma client generation and package builds are already run by turbo (`dev` dependsOn).
 *
 * Skip parts with DEV_SKIP_INFRA=1 (you run the services yourself) or DEV_SKIP_MIGRATE=1.
 * Run it on its own with `pnpm dev:setup`.
 */
import { spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const step = (msg) => console.log(`\x1b[36m[dev-setup]\x1b[0m ${msg}`);
const warn = (msg) => console.warn(`\x1b[33m[dev-setup]\x1b[0m ${msg}`);

function run(cmd, args, { quiet = false } = {}) {
  const res = spawnSync(cmd, args, { cwd: root, stdio: quiet ? 'ignore' : 'inherit' });
  return res.status === 0;
}

/** True when the Docker daemon answers; on macOS it opens Docker Desktop and waits up to 2 min. */
function dockerReady() {
  if (run('docker', ['info'], { quiet: true })) return true;
  if (process.platform !== 'darwin' || !run('open', ['-a', 'Docker'], { quiet: true }))
    return false;
  step('starting Docker Desktop…');
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    spawnSync('sleep', ['2']);
    if (run('docker', ['info'], { quiet: true })) return true;
  }
  return false;
}

const SERVICES = { postgres: 5432, redis: 6379, minio: 9000 };

/** True when something accepts TCP connections on localhost:port. */
function portOpen(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function allPortsOpen() {
  const open = await Promise.all(Object.values(SERVICES).map(portOpen));
  return open.every(Boolean);
}

function docker(args) {
  const res = spawnSync('docker', args, { cwd: root, encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : '';
}

/**
 * Containers for these services that were created from this folder earlier, under any compose
 * project name. Reusing them keeps the existing database, Redis data and uploaded files.
 */
function existingContainers() {
  const found = {};
  for (const service of Object.keys(SERVICES)) {
    const id = docker([
      'ps',
      '-aq',
      '--filter',
      `label=com.docker.compose.project.working_dir=${root}`,
      '--filter',
      `label=com.docker.compose.service=${service}`,
    ]).split('\n')[0];
    if (id) found[service] = id;
  }
  return Object.keys(found).length === Object.keys(SERVICES).length ? Object.values(found) : null;
}

/** Waits until each container is healthy (or running, when it has no healthcheck). */
function waitHealthy(ids, timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const states = ids.map((id) =>
      docker([
        'inspect',
        '--format',
        '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}',
        id,
      ]),
    );
    if (states.every((s) => s === 'healthy' || s === 'running')) return true;
    spawnSync('sleep', ['1']);
  }
  return false;
}

// 0. dependencies — after a pull a package may depend on a workspace package that is not linked
// yet ("Cannot find module '@uvs/…'"). With nothing to do this takes about a second.
if (process.env.DEV_SKIP_INSTALL !== '1') {
  if (!run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline', '--reporter=silent'])) {
    warn('pnpm install failed — see the output above (lockfile changed? run `pnpm install`).');
    process.exit(1);
  }
}

// 1. .env
const envFile = join(root, '.env');
if (!existsSync(envFile)) {
  copyFileSync(join(root, '.env.example'), envFile);
  step('created .env from .env.example — add your API keys there');
}

// Prisma only reads packages/database/.env, so hand the root .env to every command run below
// (values already set in the shell win).
process.loadEnvFile(envFile);

// 2. infra
if (process.env.DEV_SKIP_INFRA === '1') {
  step('DEV_SKIP_INFRA=1 — not starting Docker services');
} else if (await allPortsOpen()) {
  step('postgres, redis and minio are already running');
} else if (!dockerReady()) {
  warn(
    'Docker is not running — start Docker Desktop (or set DEV_SKIP_INFRA=1 if postgres/redis/minio run elsewhere).',
  );
  process.exit(1);
} else {
  const ids = existingContainers();
  if (ids) {
    step('starting your existing postgres, redis, minio containers…');
    if (!run('docker', ['start', ...ids], { quiet: true }) || !waitHealthy(ids)) {
      warn('the existing containers did not become healthy — check `docker ps -a`.');
      process.exit(1);
    }
  } else {
    step('starting postgres, redis, minio…');
    if (!run('docker', ['compose', 'up', '-d', '--wait', ...Object.keys(SERVICES)])) {
      warn('docker compose failed — see the output above.');
      process.exit(1);
    }
  }
}

// 3. migrations
if (process.env.DEV_SKIP_MIGRATE === '1') {
  step('DEV_SKIP_MIGRATE=1 — not applying migrations');
} else {
  // `migrate status` first: never run migrations into a database whose history is not this repo's
  // (for example one left over from an older checkout). Only pending migrations are applied.
  const status = spawnSync(
    'pnpm',
    ['--filter', '@uvs/database', 'exec', 'prisma', 'migrate', 'status'],
    {
      cwd: root,
      encoding: 'utf8',
    },
  );
  const out = `${status.stdout}${status.stderr}`;
  if (status.status === 0) {
    step('database is up to date');
  } else if (/not found locally/.test(out)) {
    warn(
      'the database has migrations this repo does not know (an older schema?) — not touching it.\n' +
        '  Point DATABASE_URL in .env at a fresh database, or reset this one yourself with `pnpm --filter @uvs/database db:reset`.',
    );
    process.exit(1);
  } else if (/not yet been applied/.test(out)) {
    step('applying database migrations…');
    if (!run('pnpm', ['--filter', '@uvs/database', 'db:deploy'])) {
      warn('migrations failed — see the output above.');
      process.exit(1);
    }
  } else {
    console.error(out);
    warn('could not read the migration status — see the output above.');
    process.exit(1);
  }
}

step('ready — starting web, api and workers');
