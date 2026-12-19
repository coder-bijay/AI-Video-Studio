import { EMPTY_SCRIPT_BRIEF, heuristicScript } from '@uvs/ai-core';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, createUser, loginAgent, resetDb, type TestApp } from './helpers.js';

describe('Video rendering (e2e)', () => {
  let t: TestApp;
  let agent: Agent;
  let csrf: string;
  let ownerId: string;
  let itemId: string;
  let versionId: string;
  let sceneCount: number;
  let projectId: string;

  const post = (path: string, body: object = {}) =>
    agent.post(`/api/v1${path}`).set('x-csrf-token', csrf).send(body);
  const get = (path: string) => agent.get(`/api/v1${path}`);

  async function asset(kind: 'IMAGE' | 'AUDIO' | 'VIDEO') {
    return t.prisma.asset.create({
      data: {
        ownerId,
        kind,
        origin: 'GENERATED',
        status: 'READY',
        storageKey: `owners/${ownerId}/${kind}/${String(Math.random())}`,
        mimeType: kind === 'IMAGE' ? 'image/png' : kind === 'AUDIO' ? 'audio/wav' : 'video/mp4',
        title: kind,
        license: 'test',
        durationSec: kind === 'IMAGE' ? null : 2,
      },
    });
  }
  async function select(
    scene: number,
    role: 'VISUAL' | 'VOICE',
    kind: 'IMAGE' | 'AUDIO' | 'VIDEO',
  ) {
    const a = await asset(kind);
    await t.prisma.mediaSelection.upsert({
      where: {
        scriptVersionId_sceneIndex_role: { scriptVersionId: versionId, sceneIndex: scene, role },
      },
      create: { ownerId, scriptVersionId: versionId, sceneIndex: scene, role, assetId: a.id },
      update: { assetId: a.id },
    });
    return a;
  }
  async function allMedia() {
    for (let i = 0; i < sceneCount; i++) {
      await select(i, 'VISUAL', 'IMAGE');
      await select(i, 'VOICE', 'AUDIO');
    }
  }

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDb(t.prisma);
    t.queue.jobs = [];
    ownerId = (await createUser(t.prisma, 'owner@example.com')).id;
    ({ agent, csrf } = await loginAgent(t.app, 'owner@example.com'));
    projectId = (
      await post('/projects', { name: 'Cat Facts', category: 'ANIMALS_NATURE' }).expect(201)
    ).body.id;
    itemId = (
      await post(`/projects/${projectId}/content-items`, { title: 'Why cats purr' }).expect(201)
    ).body.id;
    await t.prisma.contentItem.update({
      where: { id: itemId },
      data: { contentType: 'FICTIONAL' },
    });
    const content = heuristicScript({
      language: 'en',
      mode: 'IDEA',
      brief: EMPTY_SCRIPT_BRIEF,
      assets: [],
      item: {
        title: 'Why cats purr',
        topic: 'purring',
        prompt: '',
        contentType: 'FICTIONAL',
        category: 'ANIMALS_NATURE',
        riskLevel: 'LOW',
      },
      rules: {
        safety: {},
        style: { tone: '', readingLevel: '', callToAction: '' },
        disclosure: { aiGeneratedLabel: true },
      },
      defaults: { channelName: 'Cat Facts', durationSec: 30, visualStyle: 'watercolor', tone: '' },
      audience: null,
      template: { customInstructions: '' },
      claims: [],
      instructions: '',
      references: {
        contextSnapshotId: null,
        researchSnapshotId: null,
        verificationSnapshotId: null,
      },
    });
    sceneCount = content.scenes.length;
    const script = await t.prisma.script.create({
      data: { ownerId, contentItemId: itemId, language: 'en', latestVersion: 1 },
    });
    versionId = (
      await t.prisma.scriptVersion.create({
        data: {
          ownerId,
          scriptId: script.id,
          version: 1,
          language: 'en',
          origin: 'GENERATED',
          content,
          contentHash: 'h',
          claimIds: [],
          durationSec: 30,
          notes: [],
        },
      })
    ).id;
  });

  it('reports what can be rendered without exposing provider details', async () => {
    const o = (await get('/video-render-options').expect(200)).body;
    expect(o.aiAnimation).toBe(false);
    expect(o.outputs['portrait-1080']).toEqual({ width: 1080, height: 1920 });
    expect(o.defaults).toMatchObject({ output: 'portrait-1080', fps: 30 });
  });

  it('needs a visual and narration for every scene', async () => {
    await select(0, 'VISUAL', 'IMAGE');
    const res = await post(`/script-versions/${versionId}/videos`).expect(422);
    expect(res.body.code).toBe('MEDIA_INCOMPLETE');
    expect(res.body.details.missing).toContainEqual({ scene: 1, role: 'VOICE' });
    expect(res.body.details.missing).toContainEqual({ scene: 2, role: 'VISUAL' });
  });

  it('records extra formats of the same revision and refuses repeats (Phase 22)', async () => {
    await allMedia();
    const bad = await post(`/script-versions/${versionId}/videos`, {
      output: 'portrait-1080',
      extraOutputs: ['portrait-1080'],
    }).expect(400);
    expect(JSON.stringify(bad.body)).toContain('already rendered');
    await post(`/script-versions/${versionId}/videos`, {
      extraOutputs: ['landscape-1080', 'landscape-1080'],
    }).expect(400);
    const res = await post(`/script-versions/${versionId}/videos`, {
      extraOutputs: ['landscape-1080', 'square-1080'],
    }).expect(202);
    expect(res.body.video.settings.extraOutputs).toEqual([
      { preset: 'landscape-1080', width: 1920, height: 1080 },
      { preset: 'square-1080', width: 1080, height: 1080 },
    ]);
  });

  it("uses the project watermark unless the render chooses its own; logos must be the owner's (Phase 23)", async () => {
    await allMedia();
    const patch = (body: object) =>
      agent.patch(`/api/v1/projects/${projectId}`).set('x-csrf-token', csrf).send(body);
    const other = await createUser(t.prisma, 'other@example.com');
    const foreign = await t.prisma.asset.create({
      data: {
        ownerId: other.id,
        kind: 'IMAGE',
        origin: 'UPLOADED',
        status: 'READY',
        storageKey: `owners/${other.id}/logo`,
        mimeType: 'image/png',
        title: 'logo',
        license: 'own',
      },
    });
    const foreignLogo = { kind: 'LOGO', assetId: foreign.id, position: 'BOTTOM_LEFT' };
    const bad = await patch({ settings: { watermark: foreignLogo } }).expect(400);
    expect(bad.body.message).toBe('Watermark: Choose one of your own ready images as the logo');

    const logo = await asset('IMAGE');
    await patch({
      settings: { watermark: { kind: 'LOGO', assetId: logo.id, position: 'BOTTOM_LEFT' } },
    }).expect(200);
    const byDefault = await post(`/script-versions/${versionId}/videos`).expect(202);
    expect(byDefault.body.video.settings.watermark).toEqual({
      kind: 'LOGO',
      assetId: logo.id,
      position: 'BOTTOM_LEFT',
    });
    await t.prisma.video.updateMany({ data: { status: 'READY' } });

    const own = await post(`/script-versions/${versionId}/videos`, {
      watermark: { kind: 'TEXT', text: '@catfacts' },
    }).expect(202);
    expect(own.body.video.settings.watermark).toEqual({
      kind: 'TEXT',
      text: '@catfacts',
      position: 'BOTTOM_RIGHT',
    });
    await t.prisma.video.updateMany({ data: { status: 'READY' } });

    const none = await post(`/script-versions/${versionId}/videos`, { watermark: null }).expect(
      202,
    );
    expect(none.body.video.settings.watermark).toBeNull();
    await t.prisma.video.updateMany({ data: { status: 'READY' } });

    const refused = await post(`/script-versions/${versionId}/videos`, {
      watermark: foreignLogo,
    }).expect(422);
    expect(refused.body.code).toBe('WATERMARK_LOGO_INVALID');
    const long = await post(`/script-versions/${versionId}/videos`, {
      watermark: { kind: 'TEXT', text: 'x'.repeat(41) },
    }).expect(400);
    expect(long.body.message).toBe('Text: Too long (at most 40 characters)');
  });

  it("freezes the project's brand kit into each new revision (P24-08)", async () => {
    await allMedia();
    const patch = (body: object) =>
      agent.patch(`/api/v1/projects/${projectId}`).set('x-csrf-token', csrf).send(body);
    const bad = await patch({ settings: { brand: { accentColor: 'yellow' } } }).expect(400);
    expect(bad.body.message).toBe('Accent color: Use a colour like #FFD400');
    await patch({
      settings: { brand: { accentColor: '#00c2ff', captionStyle: 'BOX', endCard: ' Follow us ' } },
    }).expect(200);
    const first = await post(`/script-versions/${versionId}/videos`).expect(202);
    expect(first.body.video.settings.brand).toEqual({
      accentColor: '#00C2FF',
      captionStyle: 'BOX',
      endCard: 'Follow us',
    });
    await t.prisma.video.updateMany({ data: { status: 'READY' } });

    // A later change applies to new revisions only; the first one keeps its look.
    await patch({ settings: { brand: null } }).expect(200);
    const second = await post(`/script-versions/${versionId}/videos`).expect(202);
    expect(second.body.video.settings.brand).toBeNull();
    const kept = await t.prisma.video.findUniqueOrThrow({ where: { id: first.body.video.id } });
    expect((kept.settings as { brand: unknown }).brand).toEqual(first.body.video.settings.brand);
  });

  it('queues a new revision with frozen scenes, defaulting to 1080×1920 at 30 fps (AC-09.4, P09-WK-05)', async () => {
    await allMedia();
    const res = await post(`/script-versions/${versionId}/videos`).expect(202);
    expect(res.body.video).toMatchObject({ revision: 1, status: 'QUEUED', mode: 'TEMPLATE' });
    expect(res.body.video.settings).toEqual({
      preset: 'portrait-1080',
      width: 1080,
      height: 1920,
      fps: 30,
      burnSubtitles: true,
      highlightWords: true,
      showTitle: true,
      music: true,
      musicVolume: 0.35,
      soundEffects: true,
      song: false,
      watermark: null,
      brand: null,
      extraOutputs: [],
    });
    expect(res.body.video.formats).toEqual([]);
    const [job] = t.queue.jobs;
    expect([job?.queue, job?.name]).toEqual(['render', 'video.render']);
    expect((job?.payload as { data: unknown }).data).toEqual({ videoId: res.body.video.id });

    expect((await post(`/script-versions/${versionId}/videos`).expect(409)).body.code).toBe(
      'RENDER_IN_PROGRESS',
    );

    const first = await t.prisma.videoScene.findFirstOrThrow({
      where: { videoId: res.body.video.id, index: 0 },
    });
    await t.prisma.video.update({ where: { id: res.body.video.id }, data: { status: 'READY' } });
    // Changing a scene's media afterwards does not touch revision 1.
    const replacement = await select(0, 'VISUAL', 'IMAGE');
    const second = await post(`/script-versions/${versionId}/videos`, {
      output: 'portrait-720',
      fps: 25,
      burnSubtitles: false,
    }).expect(202);
    expect(second.body.video.revision).toBe(2);
    expect(second.body.video.settings).toMatchObject({
      width: 720,
      height: 1280,
      fps: 25,
      burnSubtitles: false,
    });
    expect(
      (
        await t.prisma.videoScene.findFirstOrThrow({
          where: { videoId: res.body.video.id, index: 0 },
        })
      ).visualAssetId,
    ).toBe(first.visualAssetId);
    expect(
      (
        await t.prisma.videoScene.findFirstOrThrow({
          where: { videoId: second.body.video.id, index: 0 },
        })
      ).visualAssetId,
    ).toBe(replacement.id);

    const list = (await get(`/content-items/${itemId}/videos`).expect(200)).body;
    expect(list.map((v: { revision: number }) => v.revision)).toEqual([2, 1]);
    const detail = (await get(`/videos/${second.body.video.id}`).expect(200)).body;
    expect(detail.scenes).toHaveLength(sceneCount);
    expect(detail.job.status).toBe('QUEUED');
    expect(detail.videoUrl).toBeNull(); // nothing to play until it is rendered
  });

  it('queues one render when Render is pressed twice at once (QA audit)', async () => {
    await allMedia();
    const results = await Promise.all([
      post(`/script-versions/${versionId}/videos`),
      post(`/script-versions/${versionId}/videos`),
      post(`/script-versions/${versionId}/videos`),
    ]);
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([202, 409, 409]);
    expect(await t.prisma.video.count({ where: { contentItemId: itemId } })).toBe(1);
    expect(t.queue.jobs.filter((j) => j.name === 'video.render')).toHaveLength(1);
  });

  it('lets a new render start once the waiting one is cancelled or its job died (QA review)', async () => {
    await allMedia();
    const first = await post(`/script-versions/${versionId}/videos`).expect(202);
    // Still waiting for the worker: refused.
    expect((await post(`/script-versions/${versionId}/videos`).expect(409)).body.code).toBe(
      'RENDER_IN_PROGRESS',
    );
    await post(`/jobs/${first.body.job.id}/cancel`).expect(200);
    // The cancelled video is still QUEUED until the worker reaches it, but no longer blocks.
    const second = await post(`/script-versions/${versionId}/videos`).expect(202);
    // A render whose job died (dead-lettered) while the video says RENDERING does not block either.
    await t.prisma.video.update({
      where: { id: second.body.video.id },
      data: { status: 'RENDERING' },
    });
    await t.prisma.generationJob.update({
      where: { id: second.body.job.id },
      data: { status: 'FAILED' },
    });
    await post(`/script-versions/${versionId}/videos`).expect(202);
  });

  it('checks modes: AI animation needs a provider or clips, hybrid needs a mode per scene (AC-09.2)', async () => {
    await allMedia();
    expect(
      (await post(`/script-versions/${versionId}/videos`, { mode: 'AI_ANIMATION' }).expect(422))
        .body.code,
    ).toBe('AI_ANIMATION_UNAVAILABLE');
    // Only kids rhymes can be sung.
    expect(
      (await post(`/script-versions/${versionId}/videos`, { song: true }).expect(422)).body.code,
    ).toBe('SONG_NEEDS_KIDS_RHYME');
    expect(
      (
        await post(`/script-versions/${versionId}/videos`, {
          mode: 'HYBRID',
          sceneModes: ['TEMPLATE'],
        }).expect(422)
      ).body.code,
    ).toBe('SCENE_MODES_MISMATCH');
    // A scene whose visual is already a clip can be "AI animated" without a provider.
    await select(0, 'VISUAL', 'VIDEO');
    const modes = Array.from({ length: sceneCount }, (_, i) =>
      i === 0 ? 'AI_ANIMATION' : 'TEMPLATE',
    );
    const res = await post(`/script-versions/${versionId}/videos`, {
      mode: 'HYBRID',
      sceneModes: modes,
    }).expect(202);
    const scenes = await t.prisma.videoScene.findMany({
      where: { videoId: res.body.video.id },
      orderBy: { index: 'asc' },
    });
    expect(scenes.map((s) => s.mode)).toEqual(modes);
    await post(`/script-versions/${versionId}/videos`, { mode: 'TEMPLATE', fps: 60 }).expect(400);
    await post(`/script-versions/${versionId}/videos`, { mode: 'TEMPLATE', output: '4k' }).expect(
      400,
    );
  });

  it('refuses versions with blocking issues and hides other owners’ videos', async () => {
    await allMedia();
    await t.prisma.scriptVersion.update({ where: { id: versionId }, data: { traceable: false } });
    expect((await post(`/script-versions/${versionId}/videos`).expect(422)).body.code).toBe(
      'SCRIPT_NOT_TRACEABLE',
    );
    await t.prisma.scriptVersion.update({ where: { id: versionId }, data: { traceable: true } });
    const v = (await post(`/script-versions/${versionId}/videos`).expect(202)).body.video;

    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    await other.agent.get(`/api/v1/videos/${v.id}`).expect(404);
    await other.agent.get(`/api/v1/content-items/${itemId}/videos`).expect(404);
    await other.agent
      .post(`/api/v1/script-versions/${versionId}/videos`)
      .set('x-csrf-token', other.csrf)
      .send({})
      .expect(404);
  });

  it('exports the content package of a script version, for its owner only', async () => {
    await allMedia();
    const res = await get(`/script-versions/${versionId}/package.md`).expect(200);
    expect(res.headers['content-type']).toContain('text/markdown');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="why-cats-purr-v1-package.md"',
    );
    expect(res.text).toMatch(/^# Why cats purr\n/);
    for (const h of ['Scenes', 'Image prompts', 'Music and sound', 'Title', 'Hashtags'])
      expect(res.text).toContain(`\n## ${h}\n`);
    expect(res.text.match(/^### Scene \d+$/gm)).toHaveLength(sceneCount);
    // No claims behind this script, so no sources are listed.
    expect(res.text).not.toContain('## Sources');

    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    await other.agent.get(`/api/v1/script-versions/${versionId}/package.md`).expect(404);
  });

  it('opens a version stored before a script field existed', async () => {
    const row = await t.prisma.scriptVersion.findUniqueOrThrow({ where: { id: versionId } });
    const { hookVariants: _h, learningGoals: _l, ...old } = row.content as Record<string, string[]>;
    await t.prisma.scriptVersion.update({ where: { id: versionId }, data: { content: old } });
    const v = (await get(`/script-versions/${versionId}`).expect(200)).body;
    expect(v.content.hookVariants).toEqual([]);
    expect(v.content.learningGoals).toEqual([]);
    await get(`/script-versions/${versionId}/package.md`).expect(200);
  });

  it('exports SubRip subtitles: planned from the script, exact from the rendered video', async () => {
    // Before any render: planned timing from the script, voiced scenes timed by their narration.
    await allMedia();
    const planned = await get(`/script-versions/${versionId}/subtitles.srt`).expect(200);
    expect(planned.headers['content-type']).toContain('application/x-subrip');
    expect(planned.headers['content-disposition']).toBe(
      'attachment; filename="why-cats-purr-v1.srt"',
    );
    expect(planned.text).toMatch(/^1\n00:00:00,000 --> 00:00:0\d,\d{3}\n/);
    expect(planned.text.split('\n\n').length).toBeGreaterThanOrEqual(sceneCount - 1);

    const v = (await post(`/script-versions/${versionId}/videos`).expect(202)).body.video;
    expect((await get(`/videos/${v.id}/subtitles.srt`).expect(409)).body.code).toBe(
      'SUBTITLES_NOT_READY',
    );
    const vtt = await asset('VIDEO');
    const key = `owners/${ownerId}/subs.vtt`;
    await t.storage.put(
      key,
      new TextEncoder().encode('WEBVTT\n\n1\n00:00:00.500 --> 00:00:02.000\nCats purr.\n'),
      'text/vtt',
    );
    const sub = await t.prisma.asset.update({
      where: { id: vtt.id },
      data: { kind: 'SUBTITLE', storageKey: key, mimeType: 'text/vtt' },
    });
    await t.prisma.video.update({
      where: { id: v.id },
      data: { status: 'READY', subtitleAssetId: sub.id },
    });
    const srt = await get(`/videos/${v.id}/subtitles.srt`).expect(200);
    expect(srt.text).toBe('1\n00:00:00,500 --> 00:00:02,000\nCats purr.\n');
    expect(srt.headers['content-disposition']).toBe('attachment; filename="why-cats-purr-r1.srt"');

    // Owner-scoped like everything else.
    await createUser(t.prisma, 'other@example.com');
    const other = await loginAgent(t.app, 'other@example.com');
    await other.agent.get(`/api/v1/videos/${v.id}/subtitles.srt`).expect(404);
    await other.agent.get(`/api/v1/script-versions/${versionId}/subtitles.srt`).expect(404);
  });
});
