import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findRepoRoot } from './env-file';

function fakeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'avs-env-'));
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
  const app = join(root, 'apps', 'api', 'src');
  mkdirSync(app, { recursive: true });
  return { root, app };
}

test('finds the repo root from a nested app folder', () => {
  const { root, app } = fakeRepo();
  assert.equal(findRepoRoot(app), root);
});

test('outside a repo (deployed image) there is no root', () => {
  assert.equal(findRepoRoot(mkdtempSync(join(tmpdir(), 'avs-none-'))), null);
});

test('the root .env fills gaps but never overrides real environment variables', () => {
  // loadRootEnv caches per process, so check the Node primitive it relies on.
  const { root } = fakeRepo();
  const file = join(root, '.env');
  writeFileSync(file, 'AVS_T_SET=from_file\nAVS_T_GAP=from_file\n');
  process.env.AVS_T_SET = 'from_env';
  delete process.env.AVS_T_GAP;
  process.loadEnvFile(file);
  assert.equal(process.env.AVS_T_SET, 'from_env');
  assert.equal(process.env.AVS_T_GAP, 'from_file');
});
