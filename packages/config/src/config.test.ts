import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, storageConfigured } from './index';

test('every setting has a working default, so an empty environment boots in development', () => {
  const cfg = loadConfig({});
  assert.equal(cfg.PORT, 4000);
  assert.equal(cfg.SEARCH_PROVIDER, '');
  assert.equal(cfg.BURN_SUBTITLES, false);
  assert.match(cfg.FONT_FILE, /NotoSans-Regular/);
});

test('storage counts as configured unless production still points at the local default', () => {
  assert.equal(storageConfigured({ NODE_ENV: 'development', S3_ENDPOINT: 'http://localhost:9000' }), true);
  assert.equal(storageConfigured({ NODE_ENV: 'production', S3_ENDPOINT: 'http://localhost:9000' }), false);
  assert.equal(storageConfigured({ NODE_ENV: 'production', S3_ENDPOINT: 'not a url' }), false);
  assert.equal(storageConfigured({ NODE_ENV: 'production', S3_ENDPOINT: 'https://abc.r2.cloudflarestorage.com' }), true);
});
