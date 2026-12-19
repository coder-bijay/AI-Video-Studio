import { createHash } from 'node:crypto';
import {
  applyReferenceRhythm,
  assembleScriptContext,
  generateScript,
  canLengthen,
  fitClipScenes,
  heuristicScript,
  isTooShort,
  lengthenScript,
  LONG_VIDEO_SEC,
  requestedSeconds,
  reviseScript,
  spokenSeconds,
  withoutSilence,
  type LlmAdapter,
  type ProviderAttempt,
  LlmError,
  type ScriptAsset,
  type ScriptClaim,
  type ScriptContent,
  type ScriptContext,
  totalDuration,
  translateScript,
  type GenerationUsage,
} from '@uvs/ai-core';
import { type Prisma, type PrismaClient, recordUsage } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import {
  InvalidPayloadError,
  type JobHandler,
  markTemporary,
  UnrecoverableError,
} from '@uvs/queue';
import type { Language } from '@uvs/shared-types';
import { rhythmOf, scriptJobPayloadSchema, videoBriefSchema } from '@uvs/validation';
import {
  claimsHash,
  hasBlockingIssue,
  resolvedRulesSchema,
  scriptIssues,
  referencesFromSources,
  type OriginalityReference,
  type TraceClaim,
} from '@uvs/verification-core';

export interface ScriptDeps {
  prisma: PrismaClient;
  llm: LlmAdapter;
  logger: Logger;
}

interface FrozenClaim {
  id: string;
  text: string;
  type: 'FACTUAL' | 'CREATIVE';
  status: TraceClaim['status'];
  removed: boolean;
}

/** Language the evidence (and so the claim text) is in. */
export const CLAIMS_LANGUAGE = 'en';

const safeMessage = (err: unknown) =>
  err instanceof LlmError ? err.message : 'Script generation failed';
const hashContent = (c: ScriptContent) =>
  createHash('sha256').update(JSON.stringify(c)).digest('hex');

/**
 * content.script: write the script in the first language and translate it into the others.
 * Re-checks the verification gate here too (defence in depth), then stores each language as a
 * new immutable version with its traceability and safety issues (P07-BE-03..06).
 */
export function createScriptHandler({ prisma, llm: baseLlm, logger }: ScriptDeps): JobHandler {
  return async (job, _token, signal) => {
    const parsed = scriptJobPayloadSchema.safeParse(job.data);
    if (!parsed.success || !parsed.data.generationJobId)
      throw new InvalidPayloadError('Invalid content.script payload');
    const { ownerId, generationJobId, data } = parsed.data;

    const gj = await prisma.generationJob.findFirst({ where: { id: generationJobId, ownerId } });
    if (!gj || gj.status === 'CANCELLED' || gj.status === 'SUCCEEDED')
      return { skipped: gj?.status ?? 'missing' };
    const finishItem = () =>
      prisma.contentItem.updateMany({
        where: { id: data.contentItemId, ownerId, status: 'SCRIPTING' },
        data: { status: 'DRAFT' },
      });
    const fail = async (error: string) => {
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: { status: 'FAILED', error, finishedAt: new Date() },
      });
      await finishItem();
      throw new UnrecoverableError(error);
    };

    const item = await prisma.contentItem.findFirst({
      where: { id: data.contentItemId, ownerId },
      include: { project: true },
    });
    const ctxSnap = await prisma.contextSnapshot.findFirst({
      where: { id: data.contextSnapshotId, ownerId },
    });
    if (!item || !ctxSnap) return fail('The content item or its rules no longer exist');

    // Gate, again: the API checked it, but nothing reaches the model without a valid snapshot.
    let claims: FrozenClaim[] = [];
    let researchSnapshotId: string | null = null;
    // Source text the script must not copy (originality check).
    let references: OriginalityReference[] = [];
    // Fact-checking is optional per video (owner decision 2026-12-07); when it is on, nothing is relaxed.
    const factualPath = item.factCheck && item.contentType !== 'FICTIONAL';
    const unchecked = !item.factCheck && item.contentType !== 'FICTIONAL';
    if (factualPath) {
      if (!data.verificationSnapshotId)
        return fail('Factual content needs a verification snapshot');
      const vs = await prisma.verificationSnapshot.findFirst({
        where: { id: data.verificationSnapshotId, ownerId, contentItemId: item.id },
      });
      const current = vs
        ? await prisma.factClaim.findMany({ where: { ownerId, reportId: vs.reportId } })
        : [];
      if (!vs || !vs.passed || vs.claimsHash !== claimsHash(current))
        return fail('Verification is missing, failed or out of date; finalise it again');
      claims = vs.claims as unknown as FrozenClaim[];
      researchSnapshotId = vs.researchSnapshotId;
      references = referencesFromSources(
        await prisma.source.findMany({
          where: { ownerId, reportId: vs.reportId },
          select: { title: true, site: true, excerpts: true },
        }),
      );
    }
    if (unchecked) {
      // Fact-checking is off, but research the user ran is still source text the script must not copy.
      const report = await prisma.researchReport.findFirst({
        where: { ownerId, contentItemId: item.id, status: 'COMPLETED' },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (report)
        references = referencesFromSources(
          await prisma.source.findMany({
            where: { ownerId, reportId: report.id },
            select: { title: true, site: true, excerpts: true },
          }),
        );
    }
    const assertable: ScriptClaim[] = claims
      .filter((c) => !c.removed && (c.status === 'VERIFIED' || c.status === 'NOT_APPLICABLE'))
      .map(({ id, text, type }) => ({ id, text, type }));

    const raw = ctxSnap.context as Record<string, unknown>;
    const rules = resolvedRulesSchema.safeParse(raw.rules);
    if (!rules.success) return fail('The frozen rules could not be read');
    const defaults = raw.defaults as ScriptContext['defaults'];
    const audience = raw.audience as {
      name: string;
      ageMin: number | null;
      ageMax: number | null;
      safetyNotes: string;
    } | null;
    const settings = (item.project.settings ?? {}) as { customInstructions?: string };

    // The user's brief (Phase 15). Its assets are re-read so a deleted one is never used.
    const briefParsed = videoBriefSchema.safeParse(item.brief ?? {});
    const brief = briefParsed.success ? briefParsed.data : videoBriefSchema.parse({});
    const found = brief.assetIds.length
      ? await prisma.asset.findMany({
          where: {
            id: { in: brief.assetIds },
            ownerId,
            deletedAt: null,
            status: 'READY',
            kind: { in: ['IMAGE', 'VIDEO'] },
          },
        })
      : [];
    const byId = new Map(found.map((a) => [a.id, a]));
    const assets: ScriptAsset[] = brief.assetIds.flatMap((id) => {
      const a = byId.get(id);
      return a
        ? [
            {
              id: a.id,
              kind: a.kind as 'IMAGE' | 'VIDEO',
              title: a.title,
              tags: a.tags,
              durationSec: a.durationSec,
            },
          ]
        : [];
    });
    // A reference video (P24-03): only its measured rhythm is used, never its footage.
    const referenceAsset = brief.reference.assetId
      ? await prisma.asset.findFirst({
          where: {
            id: brief.reference.assetId,
            ownerId,
            deletedAt: null,
            status: 'READY',
            kind: 'VIDEO',
          },
          select: { metadata: true },
        })
      : null;
    const rhythm = referenceAsset ? rhythmOf(referenceAsset.metadata).rhythm : null;
    if (item.mode === 'FOOTAGE' && !assets.length)
      return fail('Add at least one image or clip to the brief first');
    if (item.mode === 'EXACT_BRIEF' && !brief.script)
      return fail('Add the script to follow exactly to the brief first');

    await prisma.generationJob.update({
      where: { id: gj.id },
      data: {
        status: 'RUNNING',
        progress: 10,
        attempts: { increment: 1 },
        startedAt: gj.startedAt ?? new Date(),
        provider: baseLlm.provider,
        model: baseLlm.model,
      },
    });

    // While the AI chain switches (one busy, the next tried), the bar moves on instead of sitting
    // at 10 % for a minute (QA: 97 s at "10%"), and the job records the AI that answered.
    let progress = 10;
    const onAttempt = (a: ProviderAttempt) => {
      const data: Prisma.GenerationJobUpdateInput = a.ok
        ? { provider: a.provider, model: a.model }
        : { progress: (progress = Math.min(progress + 10, 50)) };
      void prisma.generationJob
        .updateMany({ where: { id: gj.id, status: 'RUNNING' }, data })
        .catch(() => undefined);
    };
    const llm: LlmAdapter = {
      provider: baseLlm.provider,
      model: baseLlm.model,
      generateStructured: (req) => baseLlm.generateStructured({ ...req, onAttempt }),
    };

    const [primary, ...others] = data.languages as Language[];
    // The length field wins, then a length written in the request, then the project's default.
    const askedSec = brief.durationSec ?? requestedSeconds(`${item.title}\n${item.prompt}`);
    const { context, hash } = assembleScriptContext({
      language: primary ?? 'en',
      mode: item.mode,
      brief: {
        durationSec: brief.durationSec,
        script: brief.script,
        steps: brief.steps,
        hook: brief.hook,
        cta: brief.cta,
        product: brief.product,
        character: brief.character,
        music: brief.music,
        soundEffects: brief.soundEffects,
        referenceNotes: [
          brief.reference.notes,
          rhythm
            ? `Match a reference edit: ${String(rhythm.shotLengths.length)} shots of about ${String(rhythm.avgShotSec)} s, ${rhythm.pace.toLowerCase()} cutting. Keep each scene's narration short enough for its shot.`
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
        hasReference: !!brief.reference.url || !!brief.reference.notes || !!rhythm,
      },
      assets,
      item: {
        title: item.title,
        topic: item.topic ?? '',
        prompt: item.prompt,
        contentType: item.contentType,
        category: item.category,
        riskLevel: item.riskLevel,
      },
      rules: {
        safety: rules.data.safety,
        style: {
          tone: rules.data.style.tone,
          readingLevel: rules.data.style.readingLevel,
          callToAction: rules.data.style.callToAction,
        },
        disclosure: rules.data.disclosure,
      },
      defaults: {
        channelName: defaults.channelName,
        durationSec: askedSec ?? defaults.durationSec,
        visualStyle: defaults.visualStyle,
        tone: defaults.tone,
      },
      audience: audience
        ? {
            name: audience.name,
            ageMin: audience.ageMin,
            ageMax: audience.ageMax,
            safetyNotes: audience.safetyNotes,
          }
        : null,
      template: {
        customInstructions: [rules.data.style.customInstructions, settings.customInstructions ?? '']
          .filter(Boolean)
          .join('\n'),
      },
      claims: assertable,
      ...(unchecked ? { factCheck: false } : {}),
      instructions: data.instructions,
      references: {
        contextSnapshotId: ctxSnap.id,
        researchSnapshotId,
        verificationSnapshotId: data.verificationSnapshotId,
      },
    });

    const checkRules = {
      disallowedTopics: rules.data.safety.disallowedTopics,
      bannedPhrases: rules.data.style.bannedPhrases,
    };
    const issuesOf = (content: ScriptContent) =>
      scriptIssues(content, {
        claims,
        // Claims are quoted from (English) sources; wording is compared only in that language.
        compareWording: content.language === CLAIMS_LANGUAGE,
        factualPath,
        ...(unchecked ? { factCheck: false } : {}),
        rules: checkRules,
        references: rules.data.safety.requireOriginality ? references : [],
      });
    const blocking = (content: ScriptContent) =>
      issuesOf(content).filter((i) => i.severity === 'error');
    const store = async (
      content: ScriptContent,
      origin: 'GENERATED' | 'TRANSLATED',
      parentVersionId: string | null,
      notes: string[],
    ) => {
      const issues = issuesOf(content);
      return prisma.$transaction(async (tx) => {
        const script = await tx.script.upsert({
          where: { contentItemId_language: { contentItemId: item.id, language: content.language } },
          create: { ownerId, contentItemId: item.id, language: content.language, latestVersion: 1 },
          update: { latestVersion: { increment: 1 } },
        });
        return tx.scriptVersion.create({
          data: {
            ownerId,
            scriptId: script.id,
            version: script.latestVersion,
            language: content.language,
            origin,
            parentVersionId,
            content: content,
            contentHash: hashContent(content),
            context: context as unknown as Prisma.InputJsonObject,
            contextHash: hash,
            contextSnapshotId: ctxSnap.id,
            researchSnapshotId,
            verificationSnapshotId: data.verificationSnapshotId,
            claimIds: [...new Set(content.scenes.flatMap((s) => s.claimIds))],
            issues: issues as unknown as Prisma.InputJsonArray,
            traceable: !hasBlockingIssue(issues),
            // Statements of the user's that no verified claim backs always go to a person first.
            needsReview:
              origin === 'TRANSLATED' ||
              hasBlockingIssue(issues) ||
              content.suggestions.some((x) => x.includes('not among the verified claims')),
            notes,
            durationSec: totalDuration(content),
            provider: llm.provider,
            model: llm.model,
          },
        });
      });
    };

    const versionIds: string[] = [];
    const used = (u: GenerationUsage) =>
      recordUsage(
        prisma,
        {
          ownerId,
          kind: 'LLM',
          provider: u.provider,
          model: u.model,
          quantity: u.inputTokens + u.outputTokens,
          unit: 'tokens',
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          projectId: item.projectId,
          contentItemId: item.id,
          generationJobId: gj.id,
        },
        (err) => {
          logger.warn({ err: safeMessage(err) }, 'usage not recorded');
        },
      );
    // Languages whose translation could not be made (AI busy or down): the script in the first
    // language is still kept, and the job says which languages to generate again.
    const skipped: string[] = [];
    try {
      // "Follow my script exactly" needs no AI to keep the words: when every provider is busy or
      // down, the person's own script is split into scenes on its blank lines instead of failing.
      const written = await generateScript(llm, context, signal).catch((err: unknown) => {
        if (context.mode !== 'EXACT_BRIEF' || !(err instanceof LlmError) || signal?.aborted)
          throw err;
        logger.warn(
          { reason: safeMessage(err), generationJobId },
          'AI unavailable: exact script split without it',
        );
        return {
          content: heuristicScript(context),
          usage: {
            provider: 'heuristic',
            model: 'exact-split',
            inputTokens: 0,
            outputTokens: 0,
            latencyMs: 0,
          },
        };
      });
      if (rhythm) written.content = applyReferenceRhythm(written.content, rhythm);
      const offline = written.usage.provider === 'heuristic';
      if (!offline) await used(written.usage);
      // Models often write less than was asked, most of all for long videos: ask once for more.
      // Not where more words would need more verified facts; then the script says it is shorter.
      if (
        llm.provider !== 'mock' &&
        !offline &&
        !rhythm &&
        isTooShort(written.content, context) &&
        canLengthen(context)
      ) {
        try {
          const longer = await lengthenScript(llm, context, written.content, signal);
          await used(longer.usage);
          if (
            spokenSeconds(longer.content) > spokenSeconds(written.content) &&
            blocking(longer.content).length <= blocking(written.content).length
          )
            written.content = longer.content;
        } catch (err) {
          if (signal?.aborted) throw err;
          logger.warn({ reason: safeMessage(err), generationJobId }, 'script lengthening failed');
        }
      }
      // A model draft that fails the fact checks (wording drifted from a claim, a number its claims
      // don't hold) gets one revision round with the failed checks; the better draft is kept.
      const problems = blocking(written.content);
      if (problems.length && llm.provider !== 'mock' && !offline) {
        try {
          const revised = await reviseScript(
            llm,
            context,
            written.content,
            problems.map((p) => p.message),
            signal,
          );
          await used(revised.usage);
          if (rhythm) revised.content = applyReferenceRhythm(revised.content, rhythm);
          if (blocking(revised.content).length < problems.length) written.content = revised.content;
        } catch (err) {
          if (signal?.aborted) throw err;
          logger.warn({ reason: safeMessage(err), generationJobId }, 'script revision failed');
        }
      }
      if (!offline && !rhythm && context.defaults.durationSec >= LONG_VIDEO_SEC)
        written.content = withoutSilence(written.content);
      if (!offline && !rhythm && isTooShort(written.content, context))
        written.content = {
          ...written.content,
          suggestions: [
            `You asked for about ${String(context.defaults.durationSec)} s, but the narration takes about ${String(Math.round(spokenSeconds(written.content)))} s to say. Add scenes or facts, or generate again, for a longer video.`,
            ...written.content.suggestions,
          ].slice(0, 12),
        };
      if (!offline && !rhythm && !askedSec && context.mode === 'FOOTAGE')
        written.content = fitClipScenes(written.content, context.assets);
      const first = await store(written.content, 'GENERATED', null, []);
      versionIds.push(first.id);
      await prisma.generationJob.updateMany({
        where: { id: gj.id, status: 'RUNNING' },
        data: { progress: others.length ? 60 : 90 },
      });
      for (const lang of others) {
        const t = await translateScript(llm, written.content, lang, signal).catch(
          (err: unknown) => {
            if (!(err instanceof LlmError) || !err.retryable || signal?.aborted) throw err;
            logger.warn(
              { reason: safeMessage(err), generationJobId, lang },
              'translation skipped: AI unavailable',
            );
            skipped.push(lang);
            return null;
          },
        );
        if (!t) continue;
        await used(t.usage);
        const notes =
          llm.provider === 'mock'
            ? [
                'No translation provider is configured: fixed phrases were translated, factual narration was left in the original language.',
              ]
            : ['Machine translation: review the wording before production.'];
        const v = await store(t.content, 'TRANSLATED', first.id, notes);
        versionIds.push(v.id);
      }
    } catch (err) {
      const retryable = !(err instanceof LlmError) || err.retryable;
      const final = !retryable || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      logger.warn({ reason: safeMessage(err), retryable, final, generationJobId }, 'script failed');
      if (final) {
        await prisma.generationJob.update({
          where: { id: gj.id },
          data: {
            status: 'FAILED',
            // A busy or rate-limited AI that outlasted every try: autopilot tries again later.
            error:
              err instanceof LlmError && err.retryable
                ? markTemporary(safeMessage(err))
                : safeMessage(err),
            finishedAt: new Date(),
          },
        });
        await finishItem();
      } else {
        await prisma.generationJob.update({
          where: { id: gj.id },
          data: { error: `${safeMessage(err)}; retrying` },
        });
      }
      if (!retryable) throw new UnrecoverableError(safeMessage(err));
      throw err;
    }

    // A job cancelled while it ran stays cancelled.
    await prisma.generationJob.updateMany({
      where: { id: gj.id, status: { not: 'CANCELLED' } },
      data: {
        status: 'SUCCEEDED',
        progress: 100,
        // Shown on the Script page: the written script is ready, a translation is still missing.
        error: skipped.length
          ? `Translation into ${skipped.join(', ')} was skipped because the AI is busy or unavailable; press Generate script again to add it.`
          : null,
        finishedAt: new Date(),
      },
    });
    await finishItem();
    await job.updateProgress(100);
    return { versions: versionIds };
  };
}
