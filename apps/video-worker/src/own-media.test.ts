import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeOwnMedia } from './own-media';
import { chooseMusic, defaultMood } from './produce';
import type { PrismaClient } from '@avs/database';

const scene = (order: number, visualPrompt: string, narration = '') => ({
  order,
  visualPrompt,
  narration,
  assetId: null as string | null,
  mode: 'TEMPLATE_MOTION',
});

test('own uploads go on the scenes they show, then scenes asking for them, then in order', () => {
  const scenes = [
    scene(1, 'A sunrise over the hills'),
    scene(2, 'Use my photo of our garden'),
    scene(3, 'A golden retriever dog running on the beach'),
    scene(4, 'Clouds'),
  ];
  const media = [
    { id: 'mystery', tags: ['upload'] },
    { id: 'dog', tags: ['upload', 'golden', 'retriever', 'dog', 'beach'] },
    { id: 'other', tags: ['upload'] },
  ];
  const out = placeOwnMedia(scenes, media);
  assert.deepEqual(
    out.map((s) => s.assetId),
    ['other', 'mystery', 'dog', null],
  );
  assert.ok(out.filter((s) => s.assetId).every((s) => s.mode === 'USER_ASSET'));
  // Inputs untouched.
  assert.equal(scenes[0]!.assetId, null);
});

test('without name tags uploads keep the old order', () => {
  const out = placeOwnMedia(
    [scene(1, 'x'), scene(2, 'y'), scene(3, 'z')],
    [
      { id: 'a', tags: [] },
      { id: 'b', tags: [] },
    ],
  );
  assert.deepEqual(
    out.map((s) => s.assetId),
    ['a', 'b', null],
  );
});

const fakeDb = (ownTrack: boolean) => ({ asset: { findFirst: async () => (ownTrack ? { id: 't1' } : null) } }) as unknown as PrismaClient;
const item = (music: unknown, extra: Partial<{ contentType: string; category: string; audience: string }> = {}) => ({
  music,
  contentType: extra.contentType ?? 'FACTUAL',
  category: extra.category ?? 'OTHER',
  audience: extra.audience ?? 'general',
});

test('music: owner choice first, then the brief, then the kind of video', async () => {
  assert.equal(await chooseMusic(fakeDb(true), 'u', item({ off: true }), 'upbeat', undefined), null);
  assert.deepEqual(await chooseMusic(fakeDb(true), 'u', item({ assetId: 't1' }), undefined, undefined), { source: 'upload', assetId: 't1', mood: 'calm' });
  // A track that is gone (or not the owner's) falls back to a generated one.
  assert.deepEqual(await chooseMusic(fakeDb(false), 'u', item({ assetId: 'x' }), undefined, undefined), { source: 'generated', mood: 'calm' });
  assert.deepEqual(await chooseMusic(fakeDb(true), 'u', item({ mood: 'epic' }), 'none', undefined), { source: 'generated', mood: 'epic' });
  assert.equal(await chooseMusic(fakeDb(true), 'u', item(null), 'none', undefined), null);
  assert.deepEqual(await chooseMusic(fakeDb(true), 'u', item(null), 'gentle ukulele', undefined), { source: 'generated', mood: 'gentle' });
  assert.deepEqual(await chooseMusic(fakeDb(true), 'u', item(null), undefined, 'spooky'), { source: 'generated', mood: 'mysterious' });
  assert.deepEqual(await chooseMusic(fakeDb(true), 'u', item(null, { audience: 'kids 6-9' }), undefined, undefined), { source: 'generated', mood: 'cheerful' });
});

test('default mood by kind of video', () => {
  assert.equal(defaultMood({ contentType: 'FICTIONAL', category: null, audience: null }), 'gentle');
  assert.equal(defaultMood({ contentType: 'FACTUAL', category: 'CHILDRENS_EDUCATION', audience: null }), 'cheerful');
  assert.equal(defaultMood({ contentType: 'FACTUAL', category: 'OTHER', audience: 'adults' }), 'calm');
});
