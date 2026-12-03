import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudienceSchema, checkPlatformMetadata, PublishSchema, ReviewSchema } from './index';

test('publish requires explicit confirmation', () => {
  const base = { platform: 'YOUTUBE', socialAccountId: 'a', title: 't' };
  assert.equal(PublishSchema.safeParse(base).success, false);
  assert.equal(PublishSchema.safeParse({ ...base, confirm: true }).success, true);
});

test('reword review needs new text', () => {
  assert.equal(ReviewSchema.safeParse({ decision: 'REWORD', rationale: 'too broad' }).success, false);
});

test('audience age range must be ordered', () => {
  assert.equal(AudienceSchema.safeParse({ name: 'x', ageMin: 10, ageMax: 5 }).success, false);
});

test('platform metadata limits', () => {
  assert.deepEqual(checkPlatformMetadata('YOUTUBE', { title: 'x'.repeat(101), description: '', hashtags: [] }), ['Title exceeds 100 characters']);
});
