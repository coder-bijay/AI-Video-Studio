import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from './index';

test('every setting has a working default, so an empty environment boots in development', () => {
  const cfg = loadConfig({});
  assert.equal(cfg.PORT, 4000);
  assert.equal(cfg.SEARCH_PROVIDER, '');
  assert.equal(cfg.BURN_SUBTITLES, false);
  assert.match(cfg.FONT_FILE, /NotoSans-Regular/);
});
