/**
 * Auto mode's scene media on a real Postgres: the owner's own photos first, then a different free
 * stock photo per scene (topic as fallback), and one failed photo never stops the video.
 * Runs only when TEST_DATABASE_URL is set.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ImageGenUnavailableError, StockRateLimitedError } from '@avs/ai-core';
import { PrismaClient } from '@avs/database';
import { prepareVideo, ProduceError, type ProduceDeps } from './produce';

const url = process.env.TEST_DATABASE_URL;
const scene = (order: number, visualPrompt?: string, claimIds: string[] = []) => ({
  order,
  durationSec: 5,
  narration: `scene ${order}`,
  visualPrompt,
  mode: 'TEMPLATE_MOTION',
  claimIds,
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
    assert.deepEqual(
      (({ template, captions, titleCard }) => ({ template, captions, titleCard }))(v.outputSettings as Record<string, unknown>),
      { template: 'clean', captions: true, titleCard: true },
      'auto videos get captions and the title strip, like the Make the video card',
    );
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
    assert.deepEqual(
      again,
      { videoId: r.videoId, stockScenes: 0, aiScenes: 0, aiGenerated: 0, aiClips: 0, aiClipsGenerated: 0, reused: true },
      'a re-delivered job reuses the revision',
    );
  });

  test("auto videos carry the project's default watermark; without one there is none", async () => {
    const owner = users[0]!;
    const { version, project } = await setup(owner, [scene(1, 'lion cub')], 0);
    await db.project.update({ where: { id: project.id }, data: { settings: { watermark: { text: '@LionFacts', corner: 'bottom-left' } } } });
    const { deps } = fakeStock({});
    const r = await prepareVideo({ ownerId: owner, scriptVersionId: version.id }, { db, ...deps });
    const v = await db.video.findUniqueOrThrow({ where: { id: r.videoId } });
    assert.deepEqual((v.outputSettings as { watermark: unknown }).watermark, { text: '@LionFacts', corner: 'bottom-left' });
    const plain = await setup(owner, [scene(1, 'lion cub')], 0);
    const r2 = await prepareVideo({ ownerId: owner, scriptVersionId: plain.version.id }, { db, ...deps });
    const v2 = await db.video.findUniqueOrThrow({ where: { id: r2.videoId } });
    assert.equal((v2.outputSettings as { watermark: unknown }).watermark, null);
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

  test('AI pictures come before stock, are told only VERIFIED facts, and a key without image access falls back', async () => {
    const owner = users[0]!;
    const project = await db.project.create({ data: { ownerId: owner, name: 'Lions', visualStyle: 'natural photo' } });
    const item = await db.contentItem.create({
      data: { projectId: project.id, prompt: 'Lions for kids', topic: 'lions', contentType: 'FACTUAL', status: 'SCRIPTED', mode: 'AUTO' },
    });
    const report = await db.researchReport.create({ data: { contentItemId: item.id } });
    const ok = await db.factClaim.create({
      data: { reportId: report.id, text: 'Lions live in prides.', normalizedText: 'lions live in prides', status: 'VERIFIED' },
    });
    const open = await db.factClaim.create({
      data: { reportId: report.id, text: 'Lions sleep 30 hours.', normalizedText: 'lions sleep 30 hours', status: 'UNVERIFIED' },
    });
    const script = await db.script.create({ data: { contentItemId: item.id } });
    const scenes = [scene(1, 'pride', [ok.id, open.id]), scene(2, 'cub'), scene(3, 'savanna')];
    const version = await db.scriptVersion.create({ data: { scriptId: script.id, version: 1, content: { title: 'Lions', scenes } } });

    const briefs: { facts: string[]; style?: string | null; contentType: string | null }[] = [];
    const { deps: stock, queries } = fakeStock({ cub: ['s1'], savanna: ['s2'] });
    let calls = 0;
    const r = await prepareVideo(
      { ownerId: owner, scriptVersionId: version.id },
      {
        db,
        ...stock,
        async aiImage(sc, brief) {
          briefs.push(brief);
          calls++;
          if (calls === 2) throw new ImageGenUnavailableError('no billing');
          const a = await db.asset.create({
            data: {
              ownerId: sc.ownerId,
              projectId: sc.projectId,
              type: 'IMAGE',
              storageKey: `${owner}/${tag}-${++n}.png`,
              mimeType: 'image/png',
              size: 1,
              checksum: 'c',
              confirmed: true,
              license: 'AI-generated',
            },
          });
          return { assetId: a.id, generated: 1 };
        },
      },
    );
    assert.equal(r.aiScenes, 1);
    assert.equal(r.aiGenerated, 1);
    assert.equal(calls, 2, 'no more AI calls after the key was refused');
    assert.deepEqual(briefs[0]!.facts, ['Lions live in prides.'], 'unverified facts never describe a picture');
    assert.equal(briefs[0]!.style, 'natural photo');
    assert.equal(briefs[0]!.contentType, 'FACTUAL');
    assert.deepEqual(queries, ['cub', 'savanna'], 'the remaining scenes get free photos');
    const v = await db.videoScene.findMany({ where: { videoId: r.videoId }, orderBy: { order: 'asc' } });
    assert.deepEqual(
      v.map((s) => s.mode),
      ['AI_IMAGE', 'USER_ASSET', 'USER_ASSET'],
    );
  });

  test('AI clips animate the first AI pictures, at most maxClips attempts; no access keeps the pictures', async () => {
    const owner = users[0]!;
    const { version } = await setup(owner, [scene(1, 'a'), scene(2, 'b'), scene(3, 'c'), scene(4, 'd')]);
    const asset = async (type: 'IMAGE' | 'VIDEO') =>
      (
        await db.asset.create({
          data: {
            ownerId: owner,
            type,
            storageKey: `${owner}/${tag}-${++n}.${type === 'IMAGE' ? 'png' : 'mp4'}`,
            mimeType: type === 'IMAGE' ? 'image/png' : 'video/mp4',
            size: 1,
            checksum: 'c',
            confirmed: true,
            license: 'AI-generated',
          },
        })
      ).id;
    const fromPictures: string[] = [];
    let clipCalls = 0;
    const r = await prepareVideo(
      { ownerId: owner, scriptVersionId: version.id },
      {
        db,
        maxClips: 2,
        aiImage: async () => ({ assetId: await asset('IMAGE'), generated: 1 }),
        async aiClip(sc) {
          clipCalls++;
          fromPictures.push(sc.pictureAssetId);
          return clipCalls === 1 ? { assetId: await asset('VIDEO'), generated: 1 } : { assetId: null, generated: 1 };
        },
      },
    );
    assert.equal(r.aiScenes, 4);
    assert.equal(r.aiClips, 1);
    assert.equal(r.aiClipsGenerated, 2, 'the cap counts attempts: a rejected clip was paid for too');
    const modes = (await db.videoScene.findMany({ where: { videoId: r.videoId }, orderBy: { order: 'asc' } })).map((s) => s.mode);
    assert.deepEqual(modes, ['AI_ANIMATION', 'AI_IMAGE', 'AI_IMAGE', 'AI_IMAGE']);
    assert.equal(fromPictures.length, 2);

    const again = await setup(owner, [scene(1, 'a'), scene(2, 'b')]);
    let calls = 0;
    const r2 = await prepareVideo(
      { ownerId: owner, scriptVersionId: again.version.id },
      {
        db,
        maxClips: 5,
        aiImage: async () => ({ assetId: await asset('IMAGE'), generated: 1 }),
        aiClip: async () => {
          calls++;
          throw new ImageGenUnavailableError('no video access');
        },
      },
    );
    assert.equal(calls, 1, 'no more clip calls after the key was refused');
    assert.equal(r2.aiScenes, 2, 'pictures kept');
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
