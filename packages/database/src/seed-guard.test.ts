import assert from 'node:assert/strict';
import test from 'node:test';
import { passwordResetRequested, seedCredentialsProblem } from './seed-guard';

const strong = 'a-long-random-passphrase';

test('outside production the dev defaults are allowed', () => {
  assert.equal(seedCredentialsProblem({ NODE_ENV: 'development' }), null);
  assert.equal(seedCredentialsProblem({}), null);
});

test('production needs an explicit owner email', () => {
  assert.match(seedCredentialsProblem({ NODE_ENV: 'production', ADMIN_PASSWORD: strong }) ?? '', /ADMIN_EMAIL/);
});

test('production refuses short, missing or example passwords', () => {
  const env = { NODE_ENV: 'production', ADMIN_EMAIL: 'owner@example.test' };
  assert.match(seedCredentialsProblem(env) ?? '', /at least 12/);
  assert.match(seedCredentialsProblem({ ...env, ADMIN_PASSWORD: 'short-pass' }) ?? '', /at least 12/);
  assert.match(seedCredentialsProblem({ ...env, ADMIN_PASSWORD: 'CHANGE-ME-please-now' }) ?? '', /change-me/);
});

test('production with a real email and a strong password may seed', () => {
  assert.equal(seedCredentialsProblem({ NODE_ENV: 'production', ADMIN_EMAIL: 'owner@example.test', ADMIN_PASSWORD: strong }), null);
});

test('the owner password is reset only when ADMIN_RESET_PASSWORD is exactly true', () => {
  assert.equal(passwordResetRequested({ ADMIN_RESET_PASSWORD: 'true' }), true);
  assert.equal(passwordResetRequested({ ADMIN_RESET_PASSWORD: ' TRUE ' }), true);
  for (const v of [undefined, '', 'false', '1', 'yes']) assert.equal(passwordResetRequested({ ADMIN_RESET_PASSWORD: v }), false, String(v));
});
