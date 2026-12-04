import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AudienceSchema, checkPlatformMetadata, ProjectPatchSchema, ProjectSchema, PublishSchema, RenderOptionsSchema, ReviewSchema } from './index';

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

test('project audience "None" (empty string) means no profile', () => {
  assert.equal(ProjectSchema.parse({ name: 'Cat Facts', audienceProfileId: '' }).audienceProfileId, null);
  assert.equal(ProjectPatchSchema.parse({ audienceProfileId: '' }).audienceProfileId, null);
  assert.equal(ProjectSchema.parse({ name: 'x', audienceProfileId: 'ck123' }).audienceProfileId, 'ck123');
  assert.equal(ProjectSchema.parse({ name: 'x' }).audienceProfileId, undefined);
});

test('render options default to the clean template with captions and a title strip', () => {
  assert.deepEqual(RenderOptionsSchema.parse({}), { template: 'clean', captions: true, titleCard: true });
  assert.equal(RenderOptionsSchema.safeParse({ template: 'remotion' }).success, false);
  assert.equal(RenderOptionsSchema.safeParse({ template: 'kids', width: 4000 }).success, false, 'output size cannot be set from the request');
});

test('a project patch only carries the fields sent (no defaults reset other fields)', () => {
  assert.deepEqual(ProjectPatchSchema.parse({ name: 'Renamed' }), { name: 'Renamed' });
  assert.deepEqual(ProjectPatchSchema.parse({}), {});
  assert.deepEqual(ProjectSchema.parse({ name: 'New' }), { name: 'New', category: 'OTHER', defaultLanguage: 'en', languages: ['en'], settings: {} });
});
