/**
 * Auto mode's scene media on a real Postgres: the owner's own photos first, then a different free
 * stock photo per scene (topic as fallback), and one failed photo never stops the video.
 * Runs only when TEST_DATABASE_URL is set.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { StockRateLimitedError } from '@avs/ai-core';
import { PrismaClient } from '@avs/database';
import { prepareVideo, ProduceError, type ProduceDeps } from './produce';

const url = process.env.TEST_DATABASE_URL;
const scene = (order: number, visualPrompt?: string) => ({
  order,
  durationSec: 5,
  narration: `scene ${order}`,
  visualPrompt,
  mode: 'TEMPLATE_MOTION',
  claimIds: [],
});

describe('auto mode scene media on Postgres', { skip: url ? false : 'TEST_DATABASE_URL not set' }, () => {
  let db: PrismaClient;
  const users: string[] = [];
  const tag = randomBytes(5).toString('hex');
  let n = 0;

  before(async () => {
    db = new PrismaClient({ datasourceUrl: url });
    for (const w of ['a', 'b']) users.push((await db.user.create({ data: { email: `produce-${w}-${tag}@example.test`, passwordHash: 'x' } })).id);
  });
  after(async () => {
    await db?.user.deleteMany({ where: { id: { in: users } } });
    await db?.$disconnect();
  });

  async function setup(ownerId: string, scenes: ReturnType<typeof scene>[], ownMedia = 0) {
    const project = await db.project.create({ data: { ownerId, name: 'Lions' } });
    const media = [];
    for (let i = 0; i < ownMedia; i++)
      media.push(
        await db.asset.create({
          data: {
            ownerId,
            projectId: project.id,
            type: 'IMAGE',
            storageKey: `${ownerId}/${project.id}/${tag}-${++n}.jpg`,
            mimeType: 'image/jpeg',
            size: 1,
            checksum: 'c',
            confirmed: true,
          },
        }),
      );
    const item = await db.contentItem.create({
      data: { projectId: project.id, prompt: 'Lions for kids', topic: 'lions', status: 'SCRIPTED', mode: 'AUTO', mediaAssetIds: media.map((m) => m.id) },
    });
    const script = await db.script.create({ data: { contentItemId: item.id } });
    const version = await db.scriptVersion.create({ data: { scriptId: script.id, version: 1, content: { title: 'Lions', scenes } } });
    return { project, item, version, media };
  }

  function fakeStock(results: Record<string, string[]>, failOn?: string) {
    const queries: string[] = [];
    const deps: Pick<ProduceDeps, 'findStock' | 'importStock'> = {
      async findStock(sceneText, topic, exclude) {
        queries.push(sceneText);
        const free = (q: string) => (results[q] ?? []).find((id) => !exclude.has(id)) ?? null;
        return free(sceneText) ?? free(topic);
      },
      async importStock(ownerId, projectId, externalId) {
        if (externalId === failOn) throw new Error('download failed');
        const a = await db.asset.create({
          data: {
            ownerId,
            projectId,
            type: 'IMAGE',
            storageKey: `${ownerId}/${projectId}/${tag}-${++n}.jpg`,
            mimeType: 'image/jpeg',
            size: 1,
            checksum: 'c',
            confirmed: true,
            tags: [externalId],
          },
        });
        return a.id;
      },
    };
    return { deps, queries };
  }

  test('own photos first, then a different stock photo per scene, topic as fallback', async () => {
    const owner = users[0]!;
    const { version, media, item } = await setup(owner, [scene(1, 'lion cub'), scene(2, 'lion cub'), scene(3, 'savanna'), scene(4, 'nothing matches')], 1);
    const { deps, queries } = fakeStock({ 'lion cub': ['s1', 's2'], savanna: ['s3'], lions: ['s4'] });
    const r = await prepareVideo({ ownerId: owner, scriptVersionId: version.id }, { db, ...deps });
    assert.equal(r.stockScenes, 3);
    const v = await db.video.findUniqueOrThrow({ where: { id: r.videoId }, include: { scenes: { orderBy: { order: 'asc' }, include: { asset: true } } } });
    assert.equal(v.scenes[0]!.assetId, media[0]!.id, 'the owner’s photo goes first');
    assert.deepEqual(
      v.scenes.slice(1).map((s) => s.asset?.tags[0]),
      ['s1', 's3', 's4'],
      'no stock photo is used twice; topic fills the gap',
    );
    assert.deepEqual(queries, ['lion cub', 'savanna', 'nothing matches'], 'one lookup per scene without media');
    assert.equal((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status, 'PRODUCING');
    assert.deepEqual(
      v.scenes.map((s) => s.transition),
      ['fade', 'fade', 'fade', null],
      'transitions chosen automatically',
    );

    const again = await prepareVideo({ ownerId: owner, scriptVersionId: version.id }, { db, ...deps });
    assert.deepEqual(again, { videoId: r.videoId, stockScenes: 0, reused: true }, 'a re-delivered job reuses the revision');
  });

  test('a failed photo keeps the animated background; stock off still makes the video', async () => {
    const owner = users[0]!;
    const one = await setup(owner, [scene(1, 'apple'), scene(2, 'banana')]);
    const warnings: string[] = [];
    const { deps } = fakeStock({ apple: ['bad'], banana: ['good'] }, 'bad');
    const r = await prepareVideo({ ownerId: owner, scriptVersionId: one.version.id }, { db, ...deps, warn: (m) => warnings.push(m) });
    const scenes = await db.videoScene.findMany({ where: { videoId: r.videoId }, orderBy: { order: 'asc' } });
    assert.equal(scenes[0]!.assetId, null);
    assert.equal(scenes[0]!.mode, 'TEMPLATE_MOTION');
    assert.ok(scenes[1]!.assetId);
    assert.deepEqual(warnings, ['stock photo skipped']);

    const off = await setup(owner, [scene(1, 'a')]);
    const r2 = await prepareVideo({ ownerId: owner, scriptVersionId: off.version.id }, { db });
    assert.equal(r2.stockScenes, 0);
  });

  test('a busy photo library is retried later: the error goes up and no revision is made', async () => {
    const owner = users[0]!;
    const { version } = await setup(owner, [scene(1, 'apple')]);
    const busy = {
      async findStock(): Promise<string | null> {
        throw new StockRateLimitedError(30);
      },
      async importStock(): Promise<string> {
        return 'x';
      },
    };
    await assert.rejects(prepareVideo({ ownerId: owner, scriptVersionId: version.id }, { db, ...busy }), StockRateLimitedError);
    assert.equal(await db.video.count({ where: { scriptVersionId: version.id } }), 0);
  });

  test("another owner's script is refused", async () => {
    const { version } = await setup(users[0]!, [scene(1)]);
    await assert.rejects(prepareVideo({ ownerId: users[1]!, scriptVersionId: version.id }, { db }), ProduceError);
  });
});
