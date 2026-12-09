import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AudienceSchema,
  checkPlatformMetadata,
  CreateContentItemSchema,
  PatchContentItemSchema,
  ProjectPatchSchema,
  ProjectSchema,
  PublishSchema,
  RenderOptionsSchema,
  ReviewSchema,
} from './index';

test('extra formats: known frames only, duplicates dropped; posting picks one or the main file', () => {
  const base = { prompt: 'Why cats purr' };
  assert.deepEqual(CreateContentItemSchema.parse(base).extraFormats, []);
  assert.deepEqual(CreateContentItemSchema.parse({ ...base, extraFormats: ['square-1080', 'square-1080'] }).extraFormats, ['square-1080']);
  assert.equal(CreateContentItemSchema.safeParse({ ...base, extraFormats: ['4k'] }).success, false);
  assert.equal(RenderOptionsSchema.parse({}).extraFormats, undefined, 'omitted: the idea decides');
  assert.deepEqual(PatchContentItemSchema.parse({ extraFormats: ['landscape-1080'] }).extraFormats, ['landscape-1080']);
  const pub = { platform: 'YOUTUBE', socialAccountId: 'a', title: 't', confirm: true };
  assert.equal(PublishSchema.parse(pub).format, null);
  assert.equal(PublishSchema.parse({ ...pub, format: 'square-1080' }).format, 'square-1080');
  assert.equal(PublishSchema.safeParse({ ...pub, format: 'vertical' }).success, false);
});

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
  assert.deepEqual(RenderOptionsSchema.parse({}), {
    template: 'clean',
    captions: true,
    titleCard: true,
    useItemMedia: true,
    target: 'new',
    watermark: null,
    music: null,
  });
  assert.equal(RenderOptionsSchema.safeParse({ template: 'remotion' }).success, false);
  assert.deepEqual(RenderOptionsSchema.parse({ music: { mood: 'gentle' } }).music, { mood: 'gentle' });
  assert.equal(RenderOptionsSchema.safeParse({ music: { mood: 'loud' } }).success, false, 'only known moods');
  assert.equal(RenderOptionsSchema.safeParse({ music: { mood: 'calm', assetId: 'x' } }).success, false, 'one choice at a time');
  assert.equal(RenderOptionsSchema.safeParse({ template: 'kids', width: 4000 }).success, false, 'output size cannot be set from the request');
});

test('a project patch only carries the fields sent (no defaults reset other fields)', () => {
  assert.deepEqual(ProjectPatchSchema.parse({ name: 'Renamed' }), { name: 'Renamed' });
  assert.deepEqual(ProjectPatchSchema.parse({}), {});
  assert.deepEqual(ProjectSchema.parse({ name: 'New' }), { name: 'New', category: 'OTHER', defaultLanguage: 'en', languages: ['en'], settings: {} });
});

test('content items accept a requested length between 10 s and 10 min', () => {
  assert.equal(CreateContentItemSchema.parse({ prompt: 'cats at night', targetDurationSec: 30 }).targetDurationSec, 30);
  assert.equal(CreateContentItemSchema.safeParse({ prompt: 'cats at night', targetDurationSec: 5 }).success, false);
  assert.equal(PatchContentItemSchema.parse({ targetDurationSec: null }).targetDurationSec, null);
  assert.equal(PatchContentItemSchema.safeParse({ targetDurationSec: 601 }).success, false);
  assert.equal(PatchContentItemSchema.safeParse({ targetDurationSec: 20.5 }).success, false);
});

test('languages: every supported code is accepted, unknown codes are refused', () => {
  assert.equal(CreateContentItemSchema.parse({ prompt: 'Lions for kids', languages: ['ne', 'hi', 'yue'] }).languages?.length, 3);
  assert.equal(CreateContentItemSchema.safeParse({ prompt: 'Lions for kids', languages: ['xx'] }).success, false);
});

test('social platform links are refused as evidence or as where an upload came from', async () => {
  const { AddEvidenceSchema, UploadUrlSchema } = await import('./index');
  const ev = { claimId: 'c', title: 'T', publisher: 'P', type: 'OTHER', relation: 'SUPPORTS', summary: 'S' };
  assert.equal(AddEvidenceSchema.safeParse({ ...ev, url: 'https://www.youtube.com/watch?v=1' }).success, false);
  assert.equal(AddEvidenceSchema.safeParse({ ...ev, url: 'https://en.wikipedia.org/wiki/Owl' }).success, true);
  const up = { projectId: 'p', mimeType: 'video/mp4', size: 1 };
  assert.equal(UploadUrlSchema.safeParse({ ...up, sourceUrl: 'https://www.tiktok.com/@a/video/1' }).success, false);
  assert.equal(UploadUrlSchema.safeParse(up).success, true);
});

test('watermark: text or a logo, bottom corner, nothing else', () => {
  assert.deepEqual(RenderOptionsSchema.parse({ watermark: { text: '  @LittleExplorers ' } }).watermark, { text: '@LittleExplorers', corner: 'bottom-right' });
  assert.equal(RenderOptionsSchema.parse({ watermark: { logoAssetId: 'a1', corner: 'bottom-left' } }).watermark?.corner, 'bottom-left');
  assert.equal(RenderOptionsSchema.safeParse({ watermark: {} }).success, false, 'needs text or a logo');
  assert.equal(RenderOptionsSchema.safeParse({ watermark: { text: 'x'.repeat(41) } }).success, false, 'short text only');
  assert.equal(RenderOptionsSchema.safeParse({ watermark: { text: 'a', corner: 'top-left' } }).success, false, 'bottom corners only');
  assert.equal(RenderOptionsSchema.safeParse({ watermark: { text: 'a', url: 'https://x' } }).success, false, 'no extra fields');
});

test('validation problems read as plain sentences naming the field', async () => {
  const { readableIssues, CreateContentItemSchema, SceneEditSchema, ProjectWatermarkSchema, PROMPT_MAX } = await import('./index');
  const msg = (schema: { safeParse(v: unknown): { success: boolean; error?: unknown } }, v: unknown) => {
    const r = schema.safeParse(v);
    assert.equal(r.success, false);
    return readableIssues(r.error as never);
  };
  assert.equal(msg(CreateContentItemSchema, { prompt: 'x'.repeat(PROMPT_MAX + 1) }), 'The idea is too long (at most 20,000 characters).');
  assert.equal(msg(CreateContentItemSchema, { prompt: 'hi' }), 'The idea is too short (at least 3 characters).');
  assert.equal(msg(CreateContentItemSchema, {}), 'The idea is missing or not valid.');
  assert.equal(msg(CreateContentItemSchema, { prompt: 'Parrots', targetDurationSec: 5 }), 'The length must be at least 10.');
  assert.match(msg(CreateContentItemSchema, { prompt: 'Parrots', mode: 'AUTO' }), /^Auto mode needs you to confirm/, 'refinement messages are kept');
  assert.equal(msg(SceneEditSchema, { scenes: [] }), 'The scenes must have at least 1 item.');
  assert.equal(msg(ProjectWatermarkSchema, { watermark: { text: 'a', corner: 'top' } }), 'The corner is not one of the allowed choices.');
  assert.equal(msg(ProjectWatermarkSchema, { watermark: null, extra: 1 }), 'Unknown field: extra.');
  assert.ok(CreateContentItemSchema.safeParse({ prompt: 'Hello little explorers. '.repeat(400) }).success, 'a pasted ~9,000 character script fits');
});
