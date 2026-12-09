import {
  type LibraryVoice,
  MediaProviderError,
  type Voice,
  type VoiceAdapter,
} from '@uvs/video-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MediaService, pickVoice } from '../src/media/media.service.js';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

const voice = (id: string, name: string, kids = false): Voice => ({
  id,
  name,
  languages: ['en', 'ne'],
  description: '',
  kids,
});
const library = (id: string, name: string, language = 'en'): LibraryVoice => ({
  id,
  name,
  description: 'young · female',
  previewUrl: 'https://example.com/sample.mp3',
  ownerPublicId: `owner${id}`,
  language,
});

/** A provider whose answers the test controls. */
class FakeVoices implements VoiceAdapter {
  readonly provider = 'elevenlabs';
  readonly model = 'm';
  down = false;
  account: Voice[] = [
    voice('narrator01', 'Adam'),
    voice('kidsvoice1', 'Lily, kids storyteller', true),
  ];
  libraryByLang: Record<string, LibraryVoice[]> = {
    en: [library('librarykid1', 'Tiny Tom'), library('kidsvoice1', 'Lily, kids storyteller')],
  };
  added: LibraryVoice[] = [];
  listVoices() {
    if (this.down)
      return Promise.reject(
        new MediaProviderError('The voice provider could not be reached', true),
      );
    return Promise.resolve(this.account);
  }
  synthesize(): never {
    throw new Error('not used');
  }
  findKidsVoices(language: string) {
    return Promise.resolve(this.libraryByLang[language] ?? []);
  }
  addLibraryVoice(v: LibraryVoice) {
    this.added.push(v);
    this.account = [...this.account, voice('addedvoice1', v.name, true)];
    return Promise.resolve('addedvoice1');
  }
}

describe('Voices: kids voices and provider outages (Phase 23)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let fake: FakeVoices;
  const get = (path: string) => agent.get(`/api/v1${path}`);
  const post = (path: string, body: object) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    await createUser(t.prisma, 'owner@example.com');
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
    fake = new FakeVoices();
    // A fresh service state per test: the fake provider and empty caches.
    Object.assign(t.app.get(MediaService), {
      voice: fake,
      voiceCache: null,
      kidsCache: new Map(),
    });
  });

  it('lists kids voices first and keeps the last list during an outage', async () => {
    const first = (await get('/voices').expect(200)).body;
    expect(first.voices.map((v: Voice) => v.id)).toEqual(['kidsvoice1', 'narrator01']);
    expect(first).toMatchObject({ stale: false, kidsLibrary: true });

    fake.down = true;
    Object.assign(t.app.get(MediaService), {
      voiceCache: { at: 0, voices: first.voices as Voice[] },
    });
    const during = (await get('/voices').expect(200)).body;
    expect(during.stale).toBe(true);
    expect(during.voices).toHaveLength(2);
  });

  it('says the provider is unreachable, not that a key is missing, when nothing is cached', async () => {
    fake.down = true;
    const res = await get('/voices').expect(502);
    expect(res.body.message).toBe(
      'Could not reach the voice provider just now. Try again in a moment.',
    );
    expect(res.body.message).not.toMatch(/key/i);
  });

  it('offers library kids voices not yet in the account, falling back to English', async () => {
    await get('/voices').expect(200);
    const en = (await get('/voices/kids?language=en').expect(200)).body;
    expect(en).toMatchObject({ available: true, language: 'en' });
    expect(en.voices.map((v: LibraryVoice) => v.id)).toEqual(['librarykid1']);
    const ne = (await get('/voices/kids?language=ne').expect(200)).body;
    expect(ne.language).toBe('en');
  });

  it('adds only voices from the kids list, then lists them', async () => {
    await post('/voices/kids/add', {
      language: 'en',
      voiceId: 'notlisted99',
      ownerPublicId: 'ownernotlisted99',
    }).expect(422);
    expect(fake.added).toEqual([]);
    const res = await post('/voices/kids/add', {
      language: 'en',
      voiceId: 'librarykid1',
      ownerPublicId: 'ownerlibrarykid1',
    }).expect(201);
    expect(res.body).toEqual({ voiceId: 'addedvoice1', name: 'Tiny Tom' });
    const after = (await get('/voices').expect(200)).body;
    expect(after.voices.map((v: Voice) => v.id)).toContain('addedvoice1');
  });

  it('picks a kids voice only for kids videos', () => {
    const vs = [voice('a', 'Adam'), voice('k', 'Kid', true)];
    expect(pickVoice(vs, 'en', false)?.id).toBe('a');
    expect(pickVoice(vs, 'en', true)?.id).toBe('k');
    expect(pickVoice([voice('k', 'Kid', true)], 'en', false)?.id).toBe('k');
    expect(pickVoice([], 'en', false)).toBeUndefined();
  });
});
