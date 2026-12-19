import {
  createMockLlm,
  type LlmAdapter,
  LlmError,
  MockLlmAdapter,
  SCRIPT_SCHEMA_NAME,
} from '@uvs/ai-core';
import { createPrismaClient, type Prisma, type PrismaClient } from '@uvs/database';
import { createLogger } from '@uvs/logger';
import type { Job } from '@uvs/queue';
import type { ScriptJobPayload } from '@uvs/validation';
import { claimsHash, PLATFORM_RULES } from '@uvs/verification-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createScriptHandler } from './script.js';

const logger = createLogger({ service: 'test', level: 'silent' });
let prisma: PrismaClient;

async function resetDb() {
  const url = process.env.DATABASE_URL ?? '';
  if (!url.includes('_test')) throw new Error('Refusing to reset a non-test database');
  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`,
  );
  await prisma.$executeRawUnsafe(
    `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`,
  );
}

const FACT = 'Cats purr at frequencies between 25 and 150 hertz.';

async function seed(
  opts: { contentType?: 'FACTUAL' | 'FICTIONAL'; passed?: boolean; factCheck?: boolean } = {},
) {
  const user = await prisma.user.create({
    data: { email: `u${String(Date.now())}@x.test`, passwordHash: 'x', displayName: 'U' },
  });
  const project = await prisma.project.create({
    data: { ownerId: user.id, name: 'P', category: 'ANIMALS_NATURE', languages: ['en', 'ne'] },
  });
  const item = await prisma.contentItem.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      title: 'Why cats purr',
      topic: 'cat purring',
      category: 'ANIMALS_NATURE',
      contentType: opts.contentType ?? 'FACTUAL',
      factCheck: opts.factCheck ?? true,
      status: 'SCRIPTING',
    },
  });
  const ctx = await prisma.contextSnapshot.create({
    data: {
      ownerId: user.id,
      projectId: project.id,
      contentItemId: item.id,
      purpose: 'script',
      platformVersion: 'p',
      layers: [],
      context: {
        rules: PLATFORM_RULES,
        defaults: {
          channelName: 'Cat Facts',
          durationSec: 45,
          visualStyle: 'watercolor',
          tone: 'warm',
        },
        audience: null,
      },
      hash: 'h',
    },
  });
  const report = await prisma.researchReport.create({
    data: {
      ownerId: user.id,
      contentItemId: item.id,
      status: 'COMPLETED',
      topic: 'cat purring',
      riskLevel: 'LOW',
      plan: {},
    },
  });
  const claim = await prisma.factClaim.create({
    data: {
      ownerId: user.id,
      reportId: report.id,
      researchSnapshotId: report.id,
      text: FACT,
      normalized: 'x',
      status: 'VERIFIED',
      autoStatus: 'VERIFIED',
      reasons: [],
      riskLevel: 'LOW',
    },
  });
  const vs = await prisma.verificationSnapshot.create({
    data: {
      ownerId: user.id,
      reportId: report.id,
      contentItemId: item.id,
      researchSnapshotId: report.id,
      version: 1,
      claims: [{ id: claim.id, text: FACT, type: 'FACTUAL', status: 'VERIFIED', removed: false }],
      claimsHash: claimsHash([claim]),
      policyVersion: 'v',
      passed: opts.passed ?? true,
      issues: [],
    },
  });
  const gj = await prisma.generationJob.create({
    data: {
      ownerId: user.id,
      type: 'content.script',
      entityType: 'content_item_script',
      entityId: item.id,
      correlationId: 'c',
    },
  });
  const data: ScriptJobPayload = {
    schemaVersion: 1,
    correlationId: 'c',
    ownerId: user.id,
    entityId: item.id,
    generationJobId: gj.id,
    data: {
      contentItemId: item.id,
      contextSnapshotId: ctx.id,
      languages: ['en', 'ne'],
      verificationSnapshotId: opts.contentType === 'FICTIONAL' ? null : vs.id,
      instructions: '',
    },
  };
  return { user, item, claim, vs, gj, data };
}

const fakeJob = (data: unknown) =>
  ({
    data,
    attemptsMade: 0,
    opts: { attempts: 2 },
    updateProgress: () => Promise.resolve(),
  }) as unknown as Job;

describe('content.script handler (P07-BE-02..06)', () => {
  beforeAll(() => {
    prisma = createPrismaClient(process.env.DATABASE_URL ?? '');
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(resetDb);

  it('writes English, translates to Nepali, and links factual scenes to claims (AC-07.2/3/4)', async () => {
    const s = await seed();
    await createScriptHandler({ prisma, llm: createMockLlm(), logger })(fakeJob(s.data), undefined);

    const versions = await prisma.scriptVersion.findMany({
      include: { script: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(versions.map((v) => [v.language, v.origin, v.version])).toEqual([
      ['en', 'GENERATED', 1],
      ['ne', 'TRANSLATED', 1],
    ]);
    const [en, ne] = versions;
    expect(en?.claimIds).toEqual([s.claim.id]);
    expect(en?.traceable).toBe(true);
    expect(en?.contextHash).toMatch(/^[0-9a-f]{64}$/);
    expect(en?.verificationSnapshotId).toBe(s.vs.id);
    // Never longer than the 45 s target; shorter when there is not enough to say (no padding).
    expect(en?.durationSec).toBeGreaterThan(0);
    expect(en?.durationSec).toBeLessThanOrEqual(45);
    expect(ne?.parentVersionId).toBe(en?.id);
    expect(ne?.needsReview).toBe(true);
    expect(ne?.notes[0]).toMatch(/translation/);
    expect(ne?.claimIds).toEqual(en?.claimIds);
    expect(en?.script.id).not.toBe(ne?.script.id); // separately versioned per language
    // Model use is attributed to the job and project: one write, one translation (AC-13.3).
    const usage = await prisma.usageEvent.findMany({ where: { generationJobId: s.gj.id } });
    expect(usage).toHaveLength(2);
    expect(usage.every((u) => u.kind === 'LLM' && u.unit === 'tokens' && u.quantity > 0)).toBe(
      true,
    );
    expect(usage[0]?.projectId).toBeTruthy();
    expect(Number(usage[0]?.costUsd)).toBe(0); // the mock provider is free
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'SUCCEEDED',
    );
  });

  it('writes without sources when fact checking is off for the video', async () => {
    const s = await seed({ factCheck: false });
    await createScriptHandler({ prisma, llm: createMockLlm(), logger })(
      fakeJob({ ...s.data, data: { ...s.data.data, verificationSnapshotId: null } }),
      undefined,
    );
    const en = await prisma.scriptVersion.findFirstOrThrow({
      where: { language: 'en' },
      orderBy: { createdAt: 'asc' },
    });
    expect(en.traceable).toBe(true);
    expect(en.verificationSnapshotId).toBeNull();
    expect(en.claimIds).toEqual([]); // the verified claim of an old report is not used
    expect((en.context as { factCheck?: boolean }).factCheck).toBe(false);
    expect((await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).status).toBe(
      'SUCCEEDED',
    );
  });

  it('moves the bar while the AI chain switches and records the AI that answered (QA: 97 s at 10 %)', async () => {
    const s = await seed({ factCheck: false });
    const mock = createMockLlm();
    const seen: number[] = [];
    const progressNow = async () =>
      (await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } })).progress;
    const switching: LlmAdapter = {
      provider: 'failover',
      model: 'openai:a → gemini:b',
      generateStructured: async (req) => {
        req.onAttempt?.({
          provider: 'openai',
          model: 'a',
          ms: 5,
          ok: false,
          status: 429,
          benchedMs: 1,
        });
        // The update is fire-and-forget: wait until it lands.
        for (let i = 0; i < 50 && (await progressNow()) === 10; i++)
          await new Promise((r) => setTimeout(r, 10));
        seen.push(await progressNow());
        const r = await mock.generateStructured(req);
        req.onAttempt?.({ provider: 'gemini', model: 'b', ms: 5, ok: true, benchedMs: 0 });
        return r;
      },
    };
    await createScriptHandler({ prisma, llm: switching, logger })(
      fakeJob({ ...s.data, data: { ...s.data.data, verificationSnapshotId: null } }),
      undefined,
    );
    expect(seen[0]).toBe(20);
    await new Promise((r) => setTimeout(r, 50));
    const gj = await prisma.generationJob.findUniqueOrThrow({ where: { id: s.gj.id } });
    expect(gj.status).toBe('SUCCEEDED');
    expect([gj.provider, gj.model]).toEqual(['gemini', 'b']);
  });

  it('still checks originality against the research when fact checking is off', async () => {
    const s = await seed({ factCheck: false });
    const report = await prisma.researchReport.findFirstOrThrow({ where: { ownerId: s.user.id } });
    const passage =
      'Domestic cats often purr while they rest in a warm sunny spot, and many owners say the gentle sound helps them relax after a long and tiring day at work in the busy city centre.';
    await prisma.source.create({
      data: {
        ownerId: s.user.id,
        reportId: report.id,
        url: 'https://example.org/cat-life',
        normalizedUrl: 'example.org/cat-life',
        fingerprint: 'c'.repeat(64),
        site: 'example.org',
        title: 'Cat life',
        retrievedAt: new Date(),
        status: 'OK',
        excerpts: [passage],
        query: 'q',
        provider: 'static',
        duplicates: [],
      },
    });
    const real = createMockLlm();
    const responders = (real as unknown as { responders: Record<string, (r: unknown) => unknown> })
      .responders;
    const copying = new MockLlmAdapter({
      ...responders,
      [SCRIPT_SCHEMA_NAME]: (req) => {
        const out = (
          real as unknown as {
            responders: Record<
              string,
              (r: unknown) => { scenes: { kind: string; narration: string }[] }
            >;
          }
        ).responders[SCRIPT_SCHEMA_NAME]!(req);
        const intro = out.scenes.find((sc) => sc.kind === 'INTRO') ?? out.scenes[1]!;
        intro.narration = passage;
        return out;
      },
    });
    await createScriptHandler({ prisma, llm: copying, logger })(
      fakeJob({ ...s.data, data: { ...s.data.data, verificationSnapshotId: null } }),
      undefined,
    );
    const en = await prisma.scriptVersion.findFirstOrThrow({
      where: { language: 'en' },
      orderBy: { createdAt: 'asc' },
    });
    const issues = en.issues as unknown as { code: string; reference?: string }[];
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'COPIED_TEXT', reference: 'Cat life' }),
      ]),
    );
    expect(en.traceable).toBe(false);
  });

  it('still refuses a missing snapshot when fact checking is on', async () => {
    const s = await seed();
    await createScriptHandler({ prisma, llm: createMockLlm(), logger })(
      fakeJob({ ...s.data, data: { ...s.data.data, verificationSnapshotId: null } }),
      undefined,
    ).catch(() => undefined);
    expect(await prisma.scriptVersion.count()).toBe(0);
  });

  it('never overwrites: regenerating adds version 2 (P07-QA-03)', async () => {
    const s = await seed();
    const handler = createScriptHandler({ prisma, llm: createMockLlm(), logger });
    await handler(fakeJob(s.data), undefined);
    const first = await prisma.scriptVersion.findFirstOrThrow({ where: { language: 'en' } });
    const gj2 = await prisma.generationJob.create({
      data: {
        ownerId: s.user.id,
        type: 'content.script',
        entityType: 'content_item_script',
        entityId: s.item.id,
        correlationId: 'c2',
      },
    });
    await handler(fakeJob({ ...s.data, generationJobId: gj2.id }), undefined);
    const en = await prisma.scriptVersion.findMany({
      where: { language: 'en' },
      orderBy: { version: 'asc' },
    });
    expect(en.map((v) => v.version)).toEqual([1, 2]);
    expect(en[0]?.contentHash).toBe(first.contentHash);
    expect(en[0]?.id).toBe(first.id);
  });

  it('refuses to run when verification failed or went stale (AC-07.1)', async () => {
    const s = await seed({ passed: false });
    const llm = createMockLlm();
    await expect(
      createScriptHandler({ prisma, llm, logger })(fakeJob(s.data), undefined),
    ).rejects.toThrow(/Verification/);
    expect(llm.calls).toHaveLength(0);

    const t = await seed();
    await prisma.factClaim.update({ where: { id: t.claim.id }, data: { removed: true } });
    await expect(
      createScriptHandler({ prisma, llm, logger })(fakeJob(t.data), undefined),
    ).rejects.toThrow(/out of date/);
    expect(llm.calls).toHaveLength(0);
  });

  it('takes the fictional path without claims but still runs checks', async () => {
    const s = await seed({ contentType: 'FICTIONAL' });
    await createScriptHandler({ prisma, llm: createMockLlm(), logger })(
      fakeJob({ ...s.data, data: { ...s.data.data, languages: ['en'] } }),
      undefined,
    );
    const v = await prisma.scriptVersion.findFirstOrThrow({});
    expect(v.claimIds).toEqual([]);
    expect(v.verificationSnapshotId).toBeNull();
    expect(v.traceable).toBe(true);
  });

  it('gives a draft whose wording drifted from its claim one revision round', async () => {
    const s = await seed();
    const real = createMockLlm();
    const write = (
      real as unknown as {
        responders: Record<
          string,
          (r: unknown) => { scenes: { factual: boolean; narration: string }[] }
        >;
      }
    ).responders[SCRIPT_SCHEMA_NAME]!;
    let drafts = 0;
    const drifting = new MockLlmAdapter({
      ...(real as unknown as { responders: Record<string, (r: unknown) => unknown> }).responders,
      [SCRIPT_SCHEMA_NAME]: (req) => {
        const out = write(req);
        drafts += 1;
        if (drafts === 1)
          for (const sc of out.scenes) if (sc.factual) sc.narration = 'Cats make a happy sound.';
        return out;
      },
    });
    // The revision round is for real models; the keyless mock writer would only repeat itself.
    Object.defineProperty(drifting, 'provider', { value: 'test' });
    await createScriptHandler({ prisma, llm: drifting, logger })(fakeJob(s.data), undefined);
    expect(drafts).toBe(2);
    const en = await prisma.scriptVersion.findFirstOrThrow({
      where: { language: 'en' },
      orderBy: { createdAt: 'asc' },
    });
    expect(en.traceable).toBe(true);
    expect(en.issues).toEqual([]);
  });

  describe('length (P24-11)', () => {
    /** A real-looking model whose first draft is thin and whose second says much more. */
    async function write(contentType: 'FACTUAL' | 'FICTIONAL', prompt: string) {
      const s = await seed({ contentType });
      await prisma.contentItem.update({ where: { id: s.item.id }, data: { prompt } });
      const responders = (
        createMockLlm() as unknown as {
          responders: Record<string, (r: unknown) => { scenes: { narration: string }[] }>;
        }
      ).responders;
      const asked: { input: string; timeoutMs?: number }[] = [];
      const model = new MockLlmAdapter({
        ...responders,
        [SCRIPT_SCHEMA_NAME]: (req) => {
          asked.push(req);
          const out = responders[SCRIPT_SCHEMA_NAME]!(req);
          if (asked.length > 1)
            out.scenes = Array.from({ length: 40 }, (_, i) => ({
              ...out.scenes[0]!,
              narration: `Part ${String(i)} of the story goes on through the quiet green valley, and the small grey cat walks a little further home.`,
            }));
          return out;
        },
      });
      Object.defineProperty(model, 'provider', { value: 'test' });
      const data = { ...s.data, data: { ...s.data.data, languages: ['en'] as ['en'] } };
      await createScriptHandler({ prisma, llm: model, logger })(fakeJob(data), undefined);
      const v = await prisma.scriptVersion.findFirstOrThrow({ where: { ownerId: s.user.id } });
      return {
        asked,
        content: v.content as { scenes: unknown[]; suggestions: string[] },
      };
    }

    it('follows a length written in the request and asks once for a fuller script', async () => {
      const r = await write('FICTIONAL', 'A 5-minute story about a cat who walks home');
      expect(r.asked).toHaveLength(2);
      expect(r.asked[0]?.input).toContain('about 300 seconds long');
      expect(r.content.scenes).toHaveLength(40);
      expect(r.content.suggestions.join(' ')).not.toContain('You asked for about');
    });

    it('never asks for more words than the verified facts allow, and says it is shorter', async () => {
      const r = await write('FACTUAL', 'A 5-minute video about why cats purr');
      expect(r.asked).toHaveLength(1);
      expect(r.content.suggestions[0]).toContain('You asked for about 300 s');
    });
  });

  it('fails without storing when the model cites a claim it was not given', async () => {
    const s = await seed();
    const real = createMockLlm();
    const bad = new MockLlmAdapter({
      [SCRIPT_SCHEMA_NAME]: (req) => {
        const out = (
          real as unknown as {
            responders: Record<string, (r: unknown) => { scenes: { claimIds: string[] }[] }>;
          }
        ).responders[SCRIPT_SCHEMA_NAME]!(req);
        out.scenes[2]!.claimIds = ['00000000-0000-0000-0000-000000000000'];
        return out;
      },
    });
    await expect(
      createScriptHandler({ prisma, llm: bad, logger })(fakeJob(s.data), undefined),
    ).rejects.toThrow(/unknown claim/);
    expect(await prisma.scriptVersion.count()).toBe(0);
  });

  describe('video modes (Phase 15)', () => {
    async function withBrief(
      mode: 'FOOTAGE' | 'EXACT_BRIEF' | 'KIDS_RHYME',
      brief: Prisma.InputJsonObject,
      contentType: 'FACTUAL' | 'FICTIONAL' = 'FICTIONAL',
    ) {
      const s = await seed({ contentType });
      await prisma.contentItem.update({ where: { id: s.item.id }, data: { mode, brief } });
      return { ...s, data: { ...s.data, data: { ...s.data.data, languages: ['en'] as ['en'] } } };
    }
    const asset = (ownerId: string, title: string, over: Record<string, unknown> = {}) =>
      prisma.asset.create({
        data: {
          ownerId,
          kind: 'IMAGE',
          origin: 'UPLOADED',
          status: 'READY',
          storageKey: `k/${title}`,
          mimeType: 'image/png',
          title,
          license: 'owner',
          ...over,
        },
      });

    it('footage: one scene per ready asset in brief order; deleted ones are skipped', async () => {
      const seeded = await seed({ contentType: 'FICTIONAL' });
      const a = await asset(seeded.user.id, 'Harbour at dawn');
      const gone = await asset(seeded.user.id, 'Old', { status: 'DELETED', deletedAt: new Date() });
      const b = await asset(seeded.user.id, 'Fishing boats');
      await prisma.contentItem.update({
        where: { id: seeded.item.id },
        data: { mode: 'FOOTAGE', brief: { assetIds: [b.id, gone.id, a.id], durationSec: 20 } },
      });
      const data = { ...seeded.data, data: { ...seeded.data.data, languages: ['en'] as ['en'] } };
      await createScriptHandler({ prisma, llm: createMockLlm(), logger })(fakeJob(data), undefined);
      const v = await prisma.scriptVersion.findFirstOrThrow();
      const content = v.content as {
        mode: string;
        scenes: { kind: string; assetId: string | null }[];
      };
      expect(content.mode).toBe('FOOTAGE');
      expect(content.scenes.filter((x) => x.kind === 'POINT').map((x) => x.assetId)).toEqual([
        b.id,
        a.id,
      ]);
      expect(Math.abs(v.durationSec - 20)).toBeLessThanOrEqual(4);
    });

    it('footage with a reference video: scenes follow its measured shot lengths', async () => {
      const seeded = await seed({ contentType: 'FICTIONAL' });
      const a = await asset(seeded.user.id, 'Harbour at dawn');
      const b = await asset(seeded.user.id, 'Fishing boats');
      const ref = await asset(seeded.user.id, 'Reference edit', {
        kind: 'VIDEO',
        mimeType: 'video/mp4',
        metadata: {
          rhythmStatus: 'READY',
          rhythm: {
            durationSec: 6,
            width: 1080,
            height: 1920,
            fps: 30,
            aspect: '9:16',
            cuts: [1.5, 3.5],
            shotLengths: [1.5, 2, 2.5],
            avgShotSec: 2,
            medianShotSec: 2,
            pace: 'FAST',
            analysedSec: 6,
          },
        },
      });
      await prisma.contentItem.update({
        where: { id: seeded.item.id },
        data: {
          mode: 'FOOTAGE',
          brief: { assetIds: [a.id, b.id], reference: { assetId: ref.id } },
        },
      });
      const data = { ...seeded.data, data: { ...seeded.data.data, languages: ['en'] as ['en'] } };
      await createScriptHandler({ prisma, llm: createMockLlm(), logger })(fakeJob(data), undefined);
      const v = await prisma.scriptVersion.findFirstOrThrow();
      const content = v.content as {
        scenes: { durationSec: number; transition: string; assetId: string | null }[];
        suggestions: string[];
      };
      expect(content.scenes.map((x) => x.durationSec)).toEqual(
        content.scenes.map((_, i) => [1.5, 2, 2.5][i % 3]),
      );
      expect(content.scenes.slice(1).every((x) => x.transition === 'CUT')).toBe(true);
      expect(content.suggestions[0]).toMatch(/Paced like your reference/);
      // The reference itself is never placed in the video.
      expect(content.scenes.some((x) => x.assetId === ref.id)).toBe(false);
    });

    it('footage without usable assets and exact brief without a script fail clearly', async () => {
      const f = await withBrief('FOOTAGE', {});
      await expect(
        createScriptHandler({ prisma, llm: createMockLlm(), logger })(fakeJob(f.data), undefined),
      ).rejects.toThrow(/Add at least one image or clip/);
      expect(
        (await prisma.generationJob.findUniqueOrThrow({ where: { id: f.gj.id } })).status,
      ).toBe('FAILED');
      await resetDb();
      const e = await withBrief('EXACT_BRIEF', { script: '' });
      await expect(
        createScriptHandler({ prisma, llm: createMockLlm(), logger })(fakeJob(e.data), undefined),
      ).rejects.toThrow(/script to follow exactly/);
    });

    it('exact brief: the narration is the user script; unverified facts send it to review', async () => {
      const script = `${FACT} Cats sleep 16 hours every day. Follow us for more!`;
      const e = await withBrief('EXACT_BRIEF', { script }, 'FACTUAL');
      await createScriptHandler({ prisma, llm: createMockLlm(), logger })(
        fakeJob(e.data),
        undefined,
      );
      const v = await prisma.scriptVersion.findFirstOrThrow();
      const content = v.content as { scenes: { narration: string }[]; suggestions: string[] };
      expect(content.scenes.map((x) => x.narration).join(' ')).toBe(script);
      expect(v.claimIds).toEqual([e.claim.id]);
      expect(content.suggestions.join(' ')).toMatch(/16 hours/);
      expect(v.needsReview).toBe(true);
    });

    it('exact brief: when every AI provider is down, the script is split without it', async () => {
      const script = 'The Xpulse 210 is finally in Nepal.\n\nIt costs Rs 5,99,900.';
      const e = await withBrief('EXACT_BRIEF', { script });
      const down: LlmAdapter = {
        provider: 'failover',
        model: 'gemini:gemini-3.5-flash',
        generateStructured: () =>
          Promise.reject(new LlmError('Every AI provider is busy or unavailable right now', true)),
      };
      await createScriptHandler({ prisma, llm: down, logger })(fakeJob(e.data), undefined);
      const v = await prisma.scriptVersion.findFirstOrThrow();
      const content = v.content as { scenes: { narration: string }[] };
      expect(content.scenes.map((x) => x.narration).join(' ')).toBe(
        'The Xpulse 210 is finally in Nepal. It costs Rs 5,99,900.',
      );
      expect((await prisma.generationJob.findFirstOrThrow()).status).toBe('SUCCEEDED');
    });

    it('kids rhyme: original mascot and nursery music are stored with the script', async () => {
      const k = await withBrief('KIDS_RHYME', { steps: ['wash', 'rinse'] });
      await createScriptHandler({ prisma, llm: createMockLlm(), logger })(
        fakeJob(k.data),
        undefined,
      );
      const v = await prisma.scriptVersion.findFirstOrThrow();
      const content = v.content as { characters: unknown[]; music: { mood: string } };
      expect(content.characters).toHaveLength(1);
      expect(content.music.mood).toBe('NURSERY');
    });
  });
});
