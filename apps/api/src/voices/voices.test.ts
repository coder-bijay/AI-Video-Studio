/** Phase 8 — voice picker API: owner scoping, preview behaviour, usage tracking, item overrides. */
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadGatewayException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { VoiceProvider } from '@avs/ai-core';
import { Prisma } from '@avs/database';
import { VoicePreviewSchema } from '@avs/validation';
import type { AI, Db } from '../common/common';
import { VoicesController } from './voices.controller';

const OWNER = { id: 'u1', email: 'a@b.c' };
const OTHER = { id: 'u2', email: 'x@y.z' };

function setup(opts: { provider?: Partial<VoiceProvider> | null } = {}) {
  const project = { id: 'p1', ownerId: 'u1', settings: { voiceId: 'legacy', tone: 'calm' } as Record<string, unknown> };
  const item: { id: string; projectId: string; voiceSettings: unknown; project: typeof project } = { id: 'ci1', projectId: 'p1', voiceSettings: null, project };
  const usage: Record<string, unknown>[] = [];
  const audits: Record<string, unknown>[] = [];
  const calls = { synth: [] as { text: string; opts: unknown }[], list: 0 };

  const client = {
    project: {
      findFirst: async ({ where }: { where: { id: string; ownerId: string } }) => (where.id === 'p1' && where.ownerId === project.ownerId ? project : null),
      update: async ({ data }: { data: { settings: Record<string, unknown> } }) => Object.assign(project, data),
    },
    contentItem: {
      findFirst: async ({ where }: { where: { id: string; project: { ownerId: string } } }) =>
        where.id === 'ci1' && where.project.ownerId === project.ownerId ? item : null,
      update: async ({ data }: { data: { voiceSettings: unknown } }) => Object.assign(item, data),
    },
    projectRuleOverride: { findMany: async () => [] },
    usageEvent: { create: async ({ data }: { data: Record<string, unknown> }) => usage.push(data) },
    auditEvent: { create: async ({ data }: { data: Record<string, unknown> }) => audits.push(data) },
  };

  const provider: VoiceProvider | null =
    opts.provider === null
      ? null
      : {
          name: 'fake',
          model: 'fake-1',
          synthesize: async (text, o) => {
            calls.synth.push({ text, opts: o });
            return Buffer.from('mp3');
          },
          listVoices: async () => {
            calls.list++;
            return [{ id: 'v1', name: 'Aria', category: 'premade', labels: { gender: 'female' }, previewUrl: null }];
          },
          ...opts.provider,
        };

  const ctrl = new VoicesController({ client } as unknown as Db, { voice: provider } as unknown as AI);
  return { ctrl, project, item, usage, audits, calls };
}

const preview = (b: Record<string, unknown>) => VoicePreviewSchema.parse(b);

test('voice list reports an unconfigured provider instead of failing', async () => {
  const { ctrl } = setup({ provider: null });
  const r = await ctrl.list();
  assert.equal(r.configured, false);
  assert.deepEqual(r.voices, []);
});

test('voice list is cached between requests', async () => {
  const { ctrl, calls } = setup();
  await ctrl.list();
  const r = await ctrl.list();
  assert.equal(calls.list, 1);
  assert.equal(r.voices[0]!.name, 'Aria');
});

test('voice list provider errors become 502 without leaking details', async () => {
  const { ctrl } = setup({ provider: { listVoices: async () => Promise.reject(new Error('key sk-secret rejected')) } });
  await assert.rejects(ctrl.list(), (e: unknown) => e instanceof BadGatewayException && !String((e as Error).message).includes('sk-secret'));
});

test('voice list keeps serving the last good list during a provider outage', async () => {
  let down = false;
  const good = [{ id: 'v1', name: 'Aria', category: 'premade', labels: {}, previewUrl: null }];
  const { ctrl } = setup({ provider: { listVoices: async () => (down ? Promise.reject(new Error('fetch failed')) : good) } });
  await ctrl.list();
  down = true;
  (ctrl as unknown as { cache: { at: number } }).cache.at = 0; // expired
  const r = await ctrl.list();
  assert.equal(r.configured, true);
  assert.equal(r.voices[0]!.name, 'Aria');
});

test('preview without a provider is a 503', async () => {
  const { ctrl } = setup({ provider: null });
  await assert.rejects(ctrl.preview(OWNER, preview({ voiceId: 'v1' })), ServiceUnavailableException);
});

test('preview speaks the pronunciation-applied text with the chosen pace and records usage', async () => {
  const { ctrl, calls, usage } = setup();
  const r = await ctrl.preview(OWNER, preview({ voiceId: 'v1', pace: 1.1, text: 'A GIF of my cat', pronunciation: { GIF: 'jif' }, projectId: 'p1' }));
  assert.equal(r.spokenText, 'A jif of my cat');
  assert.ok(r.audio.startsWith('data:audio/mpeg;base64,'));
  assert.deepEqual(calls.synth[0], { text: 'A jif of my cat', opts: { voiceId: 'v1', language: 'en', pace: 1.1 } });
  assert.equal(usage.length, 1);
  assert.equal(usage[0]!.operation, 'tts_preview');
  assert.equal(usage[0]!.projectId, 'p1');
  assert.equal(usage[0]!.success, undefined);
});

test('preview uses a Nepali sample when no text is given', async () => {
  const { ctrl, calls } = setup();
  await ctrl.preview(OWNER, preview({ voiceId: 'v1', language: 'ne' }));
  assert.match(calls.synth[0]!.text, /नमस्ते/);
});

test('failed preview records an unsuccessful usage event and returns 502', async () => {
  const { ctrl, usage } = setup({ provider: { synthesize: async () => Promise.reject(new Error('boom')) } });
  await assert.rejects(ctrl.preview(OWNER, preview({ voiceId: 'v1' })), BadGatewayException);
  assert.equal(usage[0]!.success, false);
});

test("previews cannot be attributed to another owner's project", async () => {
  const { ctrl, calls } = setup();
  await assert.rejects(ctrl.preview(OTHER, preview({ voiceId: 'v1', projectId: 'p1' })), NotFoundException);
  assert.equal(calls.synth.length, 0, 'no billed call is made');
});

test('setting the project voice replaces the legacy voiceId and keeps other settings', async () => {
  const { ctrl, project, audits } = setup();
  const r = await ctrl.setProjectVoice(OWNER, 'p1', { voiceId: 'v1', pace: 0.9, pronunciation: { GIF: 'jif' } });
  assert.deepEqual(project.settings, { tone: 'calm', voice: { voiceId: 'v1', pace: 0.9, pronunciation: { GIF: 'jif' } } });
  assert.equal(r.resolved.voiceId, 'v1');
  assert.equal(r.resolved.source, 'project');
  assert.equal(audits[0]!.action, 'voice_set');
});

test('item override wins, and clearing it stores a database NULL', async () => {
  const { ctrl, item } = setup();
  const set = await ctrl.setItemVoice(OWNER, 'ci1', { voiceId: 'item-voice' });
  assert.equal(set.resolved.voiceId, 'item-voice');
  assert.equal(set.resolved.source, 'item');
  assert.equal(set.inherited.voiceId, 'legacy');

  await ctrl.setItemVoice(OWNER, 'ci1', null);
  assert.equal(item.voiceSettings, Prisma.DbNull);
  item.voiceSettings = null; // what Prisma returns after writing DbNull
  assert.equal((await ctrl.itemVoice(OWNER, 'ci1')).resolved.source, 'project');
});

test("another owner's project and item voices behave like missing ones", async () => {
  const { ctrl } = setup();
  await assert.rejects(ctrl.projectVoice(OTHER, 'p1'), NotFoundException);
  await assert.rejects(ctrl.setProjectVoice(OTHER, 'p1', { voiceId: 'v1', pace: 1, pronunciation: {} }), NotFoundException);
  await assert.rejects(ctrl.itemVoice(OTHER, 'ci1'), NotFoundException);
  await assert.rejects(ctrl.setItemVoice(OTHER, 'ci1', { pace: 1 }), NotFoundException);
});

test('request validation rejects out-of-range pace and odd voice ids', () => {
  assert.equal(VoicePreviewSchema.safeParse({ voiceId: 'v1', pace: 2 }).success, false);
  assert.equal(VoicePreviewSchema.safeParse({ voiceId: '../etc/passwd' }).success, false);
  assert.equal(VoicePreviewSchema.safeParse({ voiceId: 'v1', text: 'x'.repeat(301) }).success, false);
});

const KID = {
  id: 'k1',
  name: 'Piku - Expressive Kid Character',
  category: 'library',
  labels: { gender: 'female' },
  previewUrl: null,
  ownerPublicId: 'pub1',
  language: 'en',
  description: null,
};

test('kids voices: listed per language, minus voices already in the account; kids voices in the account are marked', async () => {
  const langs: string[] = [];
  const { ctrl } = setup({
    provider: {
      listVoices: async () => [
        { id: 'v1', name: 'Aria', category: 'premade', labels: {}, previewUrl: null },
        { id: 'k0', name: 'Gudiya - Innocent Kid Narrator', category: 'professional', labels: {}, previewUrl: null },
      ],
      findKidsVoices: async (l) => (langs.push(l), [KID, { ...KID, id: 'k0' }]),
    },
  });
  const list = await ctrl.list();
  assert.deepEqual(
    list.voices.map((v) => [v.name.split(' ')[0], v.kids]),
    [
      ['Aria', false],
      ['Gudiya', true],
    ],
  );
  const r = await ctrl.kids({ language: 'hi' });
  assert.deepEqual(
    r.voices.map((v) => v.id),
    ['k1'],
    'k0 is already in the account',
  );
  await ctrl.kids({ language: 'hi' });
  assert.deepEqual(langs, ['hi'], 'cached per language');
});

test('kids voices: a provider without a library says so; only listed voices can be added', async () => {
  assert.deepEqual(await setup().ctrl.kids({ language: 'en' }), { available: false, voices: [] });
  const added: string[] = [];
  const { ctrl, audits } = setup({
    provider: {
      findKidsVoices: async () => [KID],
      addLibraryVoice: async (owner, id) => (added.push(`${owner}/${id}`), 'new-k1'),
    },
  });
  await assert.rejects(ctrl.addKids(OWNER, { voiceId: 'random', ownerPublicId: 'pub1', language: 'en' }), /not in the kids voice list/);
  await assert.rejects(ctrl.addKids(OWNER, { voiceId: 'k1', ownerPublicId: 'someone-else', language: 'en' }), /not in the kids voice list/);
  assert.deepEqual(await ctrl.addKids(OWNER, { voiceId: 'k1', ownerPublicId: 'pub1', language: 'en' }), { voiceId: 'new-k1', name: KID.name });
  assert.deepEqual(added, ['pub1/k1']);
  assert.equal(audits.length, 1);
});

test('kids voices: provider errors become a 502 with a plain message', async () => {
  const { ctrl } = setup({
    provider: {
      findKidsVoices: async () => [KID],
      addLibraryVoice: async () => {
        throw new Error('ElevenLabs would not add this voice (your plan may have no free voice slots left).');
      },
    },
  });
  await assert.rejects(
    ctrl.addKids(OWNER, { voiceId: 'k1', ownerPublicId: 'pub1', language: 'en' }),
    (e: unknown) => e instanceof BadGatewayException && /voice slots/.test((e as Error).message),
  );
  const broken = setup({ provider: { findKidsVoices: async () => Promise.reject(new Error('key=secret')) } }).ctrl;
  await assert.rejects(broken.kids({ language: 'en' }), (e: unknown) => e instanceof BadGatewayException && !/secret/.test((e as Error).message));
});

test('kids voices: a language with none in the library gets the English ones (multilingual voices speak it)', async () => {
  const { ctrl } = setup({ provider: { findKidsVoices: async (l) => (l === 'en' ? [KID] : []) } });
  const r = await ctrl.kids({ language: 'ne' });
  assert.equal(r.available && r.language, 'en');
  assert.deepEqual(
    r.voices.map((v) => v.id),
    ['k1'],
  );
});
