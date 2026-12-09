/**
 * Content worker — Phases 4, 5 and 7:
 *   classify → prompt understanding and clarification
 *   research → research plan, source retrieval, claim extraction, evidence linking
 *   script   → gated, context-assembled, schema-validated structured scripts
 */
import './tracing';
import { randomUUID } from 'node:crypto';
import {
  assembleContext,
  briefRules,
  IDEA_RULES,
  mergeBrief,
  PLAN_RULES,
  readBrief,
  storyboardRules,
  createSearchProvider,
  fitSceneDurations,
  createTextProvider,
  keyFacts,
  type ExtractedClaim,
  type SearchProvider,
} from '@avs/ai-core';
import { loadConfig } from '@avs/config';
import { getPrisma, timed, trackJob, type JobContext } from '@avs/database';
import { createLogger } from '@avs/logger';
import {
  AUTO_RETRY_MARK,
  AUTOPILOT_SWEEP_JOB,
  createRedis,
  createWorker,
  enqueueAutopilot,
  JOB_NAME_FOR_TYPE,
  QUEUES,
  QueueClient,
  scheduleRepeating,
  type Job,
  type JobMap,
} from '@avs/queue';
import {
  dedupeSources,
  extractText,
  fingerprint,
  guardSupport,
  isCreatorPlatformUrl,
  PAGE_TEXT_MAX,
  passageHashes,
  rankSources,
  relevantExcerpt,
  safeFetch,
} from '@avs/research-core';
import {
  languageName,
  narrationShortfall,
  speechSeconds,
  type AutopilotPayload,
  type ClassifyPayload,
  type ContentCategory,
  type ContentType,
  type ResearchPayload,
  type ScriptPayload,
} from '@avs/shared-types';
import { evaluateScriptGate, normalizeClaim, POLICY_VERSION } from '@avs/verification-core';
import { runAutopilot, stopOrRetry, sweepAutopilot, type AutopilotDeps, type SweepDeps } from './autopilot';
import { finishOwnScript } from './own-script';
import { deeperQueries } from './research-plan';
import { CAREFUL_FACT_RULES, copiedFromSources, CopiedWordingError, ORIGINALITY_RULES, rewriteRule, storedPassages } from './originality';
import { prismaResearchReportStore, trackResearch } from './research-status';

const cfg = loadConfig();
const log = createLogger('content-worker');
const db = getPrisma();
const ai = createTextProvider(cfg);
// The writing AI suggests pages; each is opened through the SSRF-safe fetcher and only pages that
// load count (Wikipedia is the fallback). Nothing is ever fabricated: with none, evidence is added by hand.
const search: SearchProvider = createSearchProvider(cfg, { ai, openPage });

async function openPage(url: string) {
  // Other creators' platforms are never sources (their videos and posts are their work).
  if (isCreatorPlatformUrl(url)) return { accessible: false, url, title: undefined, text: '' };
  const page = await safeFetch(url);
  const html = page.contentType?.includes('html') ?? false;
  const title = html ? /<title[^>]*>([^<]{1,300})<\/title>/i.exec(page.text)?.[1]?.trim() : undefined;
  return {
    accessible: page.accessible && (html || (page.contentType?.startsWith('text/') ?? false)),
    url: page.url,
    title,
    text: html ? extractText(page.text, PAGE_TEXT_MAX) : page.text.slice(0, PAGE_TEXT_MAX),
  };
}
const reports = prismaResearchReportStore(db);
const redis = createRedis(cfg.REDIS_URL);
const queue = new QueueClient(createRedis(cfg.REDIS_URL));

/* ------------------------------- classify ------------------------------- */

async function classify(p: ClassifyPayload, ctx: JobContext) {
  const item = await db.contentItem.findUniqueOrThrow({
    where: { id: p.entityId },
    include: { project: { include: { audienceProfile: true } }, conversations: { include: { messages: { orderBy: { createdAt: 'asc' } } } } },
  });
  const conv = item.conversations[0];
  const userText =
    conv?.messages
      .filter((m) => m.role === 'USER')
      .map((m) => m.content)
      .join('\n') ?? item.prompt;
  const projectContext = JSON.stringify({ name: item.project.name, category: item.project.category, audience: item.project.audienceProfile?.name });

  await ctx.progress(20, 'Understanding the request');
  const c = await timed(ctx, { provider: ai.name, model: ai.model, operation: 'classify', projectId: item.projectId }, () =>
    ai.classify(userText, projectContext),
  );

  await db.contentItem.update({
    where: { id: item.id },
    data: {
      topic: c.topic,
      contentType: c.contentType,
      category: c.category,
      riskLevel: c.riskLevel,
      timeSensitive: c.timeSensitive,
      audience: c.audience,
      // Auto mode never waits for an answer: it goes ahead with the AI's best reading of the idea.
      status: c.needsClarification && item.mode !== 'AUTO' ? 'DRAFT' : 'CLASSIFIED',
      // The safety review never auto-passes: in manual mode it is ticked after classification;
      // in auto mode the owner attested to it when choosing auto mode.
      safetyChecked: item.mode === 'AUTO' ? item.safetyChecked : false,
    },
  });
  if (conv) {
    const text =
      c.needsClarification && item.mode === 'AUTO'
        ? `Auto mode: going ahead with my best reading of your idea — a ${c.contentType.toLowerCase()} video about “${c.topic}” for ${c.audience}. Edit the idea and re-create it if that is not what you meant.`
        : c.needsClarification
          ? 'I need a bit more detail before researching. What topic, audience and angle do you want for this video?'
          : `Understood: a ${c.contentType.toLowerCase()} video about “${c.topic}” for ${c.audience}. Risk: ${c.riskLevel.toLowerCase()}${c.timeSensitive ? ', time-sensitive' : ''}.` +
            (c.contentType === 'FICTIONAL' ? ' Story events will skip factual sourcing but still need a safety review.' : ' Next step: run research.');
    await db.message.create({ data: { conversationId: conv.id, role: 'ASSISTANT', content: text, attachments: { classification: { ...c } } } });
  }
}

/* ------------------------------- research ------------------------------- */

async function research(p: ResearchPayload, ctx: JobContext) {
  const report = await db.researchReport.findUniqueOrThrow({ where: { id: p.reportId }, include: { contentItem: true } });
  const item = report.contentItem;
  const requestBrief = readBrief(item.prompt);

  const classification = {
    contentType: (item.contentType ?? 'FACTUAL') as ContentType,
    category: (item.category ?? 'OTHER') as ContentCategory,
    audience: item.audience ?? 'general',
    language: (item.languages[0] ?? 'en') as 'en' | 'ne',
    timeSensitive: item.timeSensitive,
    riskLevel: item.riskLevel ?? 'LOW',
    // A pasted script or plan's first words are not its subject: its topic or title is.
    topic: item.topic ?? requestBrief.script.settings.topic ?? (requestBrief.kind === 'idea' ? item.prompt.slice(0, 80) : requestBrief.script.title),
    needsClarification: false,
  };
  const subject = classification.topic;

  // A retry or a deeper round works on the claims this report already has (with their evidence):
  // extracting again would add the same facts in new words.
  // "Key facts only": the figures (specs, prices, dates), not every sentence of a long script.
  const keyFactsOnly = item.factScope === 'KEY';
  const stored = await db.factClaim.findMany({ where: { reportId: report.id } });
  await ctx.progress(10, stored.length ? 'Using the facts found before' : 'Extracting claims');
  const claims: ExtractedClaim[] = stored.length
    ? stored.filter((c) => !c.removed)
    : await timed(ctx, { provider: ai.name, model: ai.model, operation: 'extract_claims', projectId: item.projectId }, () =>
        // A finished script: check what it says. A plan with gaps: also the facts its open steps need.
        ai.extractClaims(item.prompt, classification, { ownScript: item.ownScript && requestBrief.kind === 'script', keyFactsOnly }),
      ).then((found) => (keyFactsOnly ? keyFacts(found, subject) : found));
  const existing = new Map(stored.map((c) => [c.normalizedText, c]));
  const seen = new Set<string>();
  const created = [];
  for (const c of claims) {
    const norm = normalizeClaim(c.text);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const prior = existing.get(norm);
    if (prior) {
      created.push(prior);
      continue;
    }
    created.push(
      await db.factClaim.create({
        data: {
          reportId: report.id,
          text: c.text,
          normalizedText: norm,
          type: c.type,
          mandatory: c.mandatory,
          riskLevel: c.riskLevel,
          timeSensitive: c.timeSensitive,
          status: c.type === 'CREATIVE' ? 'NOT_APPLICABLE' : 'UNVERIFIED',
        },
      }),
    );
  }

  const factual = created.filter((c) => c.type !== 'CREATIVE');
  if (factual.length) {
    await ctx.progress(30, 'Planning research');
    const planned = await timed(ctx, { provider: ai.name, model: ai.model, operation: 'plan_research', projectId: item.projectId }, () =>
      ai.planResearch(claims, subject),
    );
    // Deeper round (auto mode, when few facts were backed): also search every still-unbacked fact
    // on its own, plus the topic, and keep the queries already tried out of it.
    const tried = new Set(Array.isArray(report.researchPlan) ? (report.researchPlan as unknown[]).filter((q): q is string => typeof q === 'string') : []);
    const plan = p.deeper ? deeperQueries(planned, factual, subject, tried) : planned;
    await db.researchReport.update({ where: { id: report.id }, data: { researchPlan: p.deeper ? [...tried, ...plan] : plan } });

    let done = 0;
    for (const query of plan) {
      await ctx.progress(30 + (50 * done++) / Math.max(1, plan.length), `Searching: ${query.slice(0, 60)}`);
      const found = rankSources(
        dedupeSources(await timed(ctx, { provider: search.name, operation: 'search', projectId: item.projectId }, () => search.search(query))).filter(
          (src) => !isCreatorPlatformUrl(src.url),
        ),
        classification.category,
      );
      for (const src of found.slice(0, 5)) {
        // Retrieve through the SSRF-safe fetcher; record inaccessible sources instead of dropping them.
        let accessible = true;
        let excerpt = src.excerpt;
        if (!src.retrieved) {
          try {
            const page = await safeFetch(src.url);
            accessible = page.accessible;
            if (page.accessible && !src.excerptComplete && page.contentType?.includes('html')) excerpt = extractText(page.text, PAGE_TEXT_MAX) || excerpt;
          } catch {
            accessible = false;
          }
        }
        const source = await db.source.upsert({
          where: { ownerId_fingerprint: { ownerId: p.ownerId, fingerprint: fingerprint(src.url) } },
          // Fingerprints of the wording (not the text) so scripts can be checked for copied passages.
          update: { accessible, retrievedAt: new Date(), metadata: { query, passages: passageHashes(excerpt ?? '') } },
          create: {
            ownerId: p.ownerId,
            url: src.url,
            title: src.title,
            publisher: src.publisher,
            author: src.author,
            type: src.type,
            accessible,
            publishedAt: src.publishedAt ? new Date(src.publishedAt) : null,
            fingerprint: fingerprint(src.url),
            metadata: { query, passages: passageHashes(excerpt ?? '') },
          },
        });
        if (!accessible) continue;
        for (const claim of factual) {
          // The parts of the page about this claim (menus at the top no longer crowd out the article).
          const shown = relevantExcerpt(excerpt ?? '', claim.text);
          const judged = await timed(ctx, { provider: ai.name, model: ai.model, operation: 'judge_evidence', projectId: item.projectId }, () =>
            ai.judgeEvidence(claim.text, { ...src, excerpt: shown }, subject),
          );
          // Every figure of the claim must be on the page the judge read ("35 PS" is not backed by "31 PS").
          const guard = guardSupport(judged.relation, claim.text, shown, subject);
          const j = guard.missing.length
            ? {
                ...judged,
                relation: guard.relation,
                summary: `${judged.summary} (Not counted as support: the page does not state ${guard.missing.join(', ')}.)`,
              }
            : judged;
          await db.claimEvidence.upsert({
            where: { claimId_sourceId: { claimId: claim.id, sourceId: source.id } },
            update: { relation: j.relation, summary: j.summary, locator: j.locator },
            create: { claimId: claim.id, sourceId: source.id, relation: j.relation, summary: j.summary, locator: j.locator },
          });
        }
      }
    }
  }

  // Hand off to the verification worker.
  const vjob = await db.generationJob.create({
    data: { ownerId: p.ownerId, type: 'VERIFY', entityType: 'ResearchReport', entityId: report.id, correlationId: p.correlationId },
  });
  await queue.enqueue('verify', {
    schemaVersion: 1,
    correlationId: p.correlationId,
    ownerId: p.ownerId,
    entityId: report.id,
    jobId: vjob.id,
    reportId: report.id,
  });
  // Only after the hand-off: if enqueueing fails, the attempt fails and the report says so.
  await db.researchReport.update({ where: { id: report.id }, data: { status: 'AWAITING_REVIEW' } });
  await db.contentItem.update({ where: { id: item.id }, data: { status: 'VERIFYING' } });
}

/* -------------------------------- script -------------------------------- */

async function script(p: ScriptPayload, ctx: JobContext) {
  const item = await db.contentItem.findUniqueOrThrow({
    where: { id: p.entityId },
    include: { project: { include: { audienceProfile: true, ruleOverrides: true } } },
  });
  const report = await db.researchReport.findFirst({
    where: { contentItemId: item.id },
    orderBy: { createdAt: 'desc' },
    include: { claims: { include: { reviews: { where: { reviewerType: 'HUMAN' }, select: { id: true } } } } },
  });

  // Defense in depth: re-evaluate the gate here and reject stale snapshots.
  if (item.factCheck && report && p.reportId && report.id !== p.reportId) throw new Error('Research snapshot is stale; a newer research report exists');
  const gate = evaluateScriptGate({
    factCheck: item.factCheck,
    contentType: (item.contentType ?? 'FACTUAL') as ContentType,
    reportFinalized: report?.status === 'FINALIZED',
    snapshotId: report?.snapshotId ?? null,
    safetyChecksPassed: item.safetyChecked,
    claims: (report?.claims ?? []).map((c) => ({
      id: c.id,
      text: c.text,
      type: c.type,
      status: c.status,
      mandatory: c.mandatory,
      removed: c.removed,
      riskLevel: c.riskLevel,
      hasHumanDecision: c.reviews.length > 0,
    })),
  });
  if (!gate.allowed) throw new Error(`Verification gate not satisfied: ${gate.blockers.map((b) => b.reason).join('; ')}`);

  const verified = (report?.claims ?? [])
    .filter((c) => !c.removed && c.type !== 'CREATIVE' && c.status === 'VERIFIED')
    .map((c) => ({ id: c.id, text: c.text }));
  const ruleSets = await db.contentRuleSet.findMany({ where: { ownerId: p.ownerId, active: true } });
  const aud = item.project.audienceProfile;
  const ctxAssembled = assembleContext({
    globalRuleSets: ruleSets.map((r) => ({ id: r.id, name: r.name, version: r.version, rules: r.rules as string[] })),
    verificationPolicyVersion: POLICY_VERSION,
    audience: aud && { ...aud, safetyRules: aud.safetyRules as string[] },
    project: {
      id: item.project.id,
      name: item.project.name,
      category: item.project.category,
      tone: item.project.tone,
      visualStyle: item.project.visualStyle,
      settings: item.project.settings as Record<string, unknown>,
    },
    overrides: item.project.ruleOverrides.map((o) => ({ ruleSetId: o.ruleSetId, version: o.version, override: o.override as Record<string, unknown> })),
    topic: item.topic ?? item.prompt,
    item: { targetDurationSec: item.targetDurationSec },
    researchSnapshotId: report?.snapshotId ?? null,
    verifiedClaims: verified,
    prompt: item.prompt,
    language: p.language,
    outputSchemaVersion: 'script.v1',
    provider: { name: ai.name, model: ai.model },
  });

  // What the owner gave: a short idea (the AI plans it all), a plan (kept, gaps filled) or a full script (word for word).
  const brief = readBrief(item.prompt);
  const targetDurationSec = Number(item.targetDurationSec ?? brief.script.settings.durationSec ?? ctxAssembled.settings.targetDurationSec) || 60;
  const write = (extraRules: string[]) =>
    timed(ctx, { provider: ai.name, model: ai.model, operation: 'generate_script', projectId: item.projectId }, () =>
      ai.generateScript({
        prompt: item.prompt,
        topic: item.topic ?? brief.script.settings.topic ?? item.prompt,
        language: p.language,
        audience: aud?.name ?? item.audience ?? 'general',
        tone: String(ctxAssembled.settings.tone),
        targetDurationSec,
        verifiedClaims: verified,
        rules: [...ctxAssembled.rules, ...ORIGINALITY_RULES, ...(item.factCheck ? [] : CAREFUL_FACT_RULES), ...briefRules(brief), ...extraRules],
      }),
    );

  if (item.ownScript && brief.kind !== 'idea') {
    // The owner's own script or plan: their words, order and picture descriptions are kept. The AI
    // only writes what a plan leaves open. With fact checking on, sentences stating facts no
    // source backed (left out in the Fact-check step) are removed and listed.
    let own: Parameters<typeof finishOwnScript>[0] = brief.script;
    if (brief.kind === 'brief') {
      await ctx.progress(30, 'Filling in the parts your plan leaves open');
      own = mergeBrief(brief.script, await write(storyboardRules(brief)));
    } else await ctx.progress(30, 'Splitting your script into scenes');
    const unbacked = item.factCheck
      ? (report?.claims ?? []).filter((c) => c.type !== 'CREATIVE' && (c.removed || c.status !== 'VERIFIED')).map((c) => ({ text: c.text }))
      : [];
    const out = finishOwnScript(own, unbacked);
    if (!out.scenes.length)
      throw new Error('Your script has no words to narrate after the unbacked facts were taken out. Edit the script or the facts and try again.');
    const allowedIds = new Set(verified.map((c) => c.id));
    for (const sc of out.scenes) sc.claimIds = sc.claimIds.filter((id) => allowedIds.has(id));
    await saveScriptVersion(item.id, p.language, out, report?.id, ctxAssembled.snapshot);
    return;
  }
  await ctx.progress(30, `Writing ${languageName(p.language)} script`);
  // A short idea gets a full plan around it; a detailed plan is followed step by step.
  const kindRules = brief.kind === 'idea' ? IDEA_RULES : PLAN_RULES;
  let out = await write(kindRules);

  // Facts are free to use; their wording is not. Rewrite once if a source is repeated word for word.
  const sources = report
    ? await db.source.findMany({ where: { ownerId: p.ownerId, evidence: { some: { claim: { reportId: report.id } } } }, select: { metadata: true } })
    : [];
  const hashes = new Set(sources.flatMap((s) => storedPassages(s.metadata)));
  let copied = copiedFromSources(out, hashes);
  if (copied.length) {
    await ctx.progress(60, 'Rewriting lines that matched a source word for word');
    out = await write([...kindRules, rewriteRule(copied)]);
    copied = copiedFromSources(out, hashes);
    if (copied.length) throw new CopiedWordingError(copied);
  }

  // Far too few words for the length (the picture would sit in silence): ask once for fuller narration.
  const short = narrationShortfall(out.scenes, targetDurationSec);
  if (short) {
    await ctx.progress(70, 'Adding narration so the words fill the video');
    const longer = await write([
      ...kindRules,
      `Your last draft's narration only fills about ${short.spokenSec} s of this ${targetDurationSec} s video. Write about ${short.wantWords} words of narration in total (about 2.5 spoken words per second), spread over the scenes so each scene's words fill its durationSec. Explain more, add examples and the greeting/ending; do not add facts that are not in the verified list.`,
    ]);
    // Keep the new draft only if it says more and copies no source wording.
    const said = (x: typeof out) => x.scenes.reduce((n, sc) => n + speechSeconds(sc.narration), 0);
    if (!copiedFromSources(longer, hashes).length && said(longer) > said(out)) out = longer;
  }

  // Hold the script to the requested length whatever the model returned.
  out.scenes = fitSceneDurations(out.scenes, targetDurationSec);

  // Model output may only cite verified claims from this snapshot.
  const allowed = new Set(verified.map((c) => c.id));
  for (const s of out.scenes) s.claimIds = s.claimIds.filter((id) => allowed.has(id));

  await saveScriptVersion(item.id, p.language, out, report?.id, ctxAssembled.snapshot);
}

async function saveScriptVersion(itemId: string, language: string, out: unknown, reportId: string | undefined, snapshot: unknown) {
  const scriptRow = (await db.script.findFirst({ where: { contentItemId: itemId } })) ?? (await db.script.create({ data: { contentItemId: itemId } }));
  const last = await db.scriptVersion.findFirst({ where: { scriptId: scriptRow.id, language }, orderBy: { version: 'desc' } });
  await db.scriptVersion.create({
    data: {
      scriptId: scriptRow.id,
      version: (last?.version ?? 0) + 1,
      language,
      content: JSON.parse(JSON.stringify(out)),
      researchReportId: reportId,
      generationContext: JSON.parse(JSON.stringify({ ...(snapshot as object), generationId: randomUUID() })),
    },
  });
  await db.contentItem.update({ where: { id: itemId }, data: { status: 'SCRIPTED' } });
}

/* ------------------------------ auto mode ------------------------------- */

const autopilotDeps: AutopilotDeps = {
  db,
  async start(name, type, ownerId, entity, extra) {
    const correlationId = randomUUID();
    const job = await db.generationJob.create({ data: { ownerId, type, entityType: entity.type, entityId: entity.id, correlationId } });
    const payload = { schemaVersion: 1 as const, correlationId, ownerId, entityId: entity.id, jobId: job.id, ...extra } as JobMap[typeof name];
    await queue.enqueue(name, payload);
  },
  async scheduleRetry(ownerId, itemId, delayMs) {
    const correlationId = randomUUID();
    const job = await db.generationJob.create({
      data: {
        ownerId,
        type: 'AUTOPILOT',
        entityType: 'ContentItem',
        entityId: itemId,
        correlationId,
        provider: AUTO_RETRY_MARK,
        message: 'Auto mode: retry scheduled',
      },
    });
    await queue.enqueue('autopilot', { schemaVersion: 1, correlationId, ownerId, entityId: itemId, jobId: job.id, retry: true }, { delay: delayMs });
  },
};

const sweepDeps: SweepDeps = {
  ...autopilotDeps,
  async queueState(type, jobId) {
    const name = JOB_NAME_FOR_TYPE[type];
    return name ? queue.state(name, jobId) : 'gone';
  },
};

/** After a step finishes: in auto mode, ask the autopilot for the next one. */
async function kickAutopilot(itemId: string, ownerId: string, correlationId: string) {
  const item = await db.contentItem.findUnique({ where: { id: itemId }, select: { mode: true } });
  if (item?.mode !== 'AUTO') return;
  await enqueueAutopilot(
    queue,
    ownerId,
    itemId,
    (cid) => db.generationJob.create({ data: { ownerId, type: 'AUTOPILOT', entityType: 'ContentItem', entityId: itemId, correlationId: cid } }),
    correlationId,
  );
}

/* --------------------------------- main --------------------------------- */

createWorker(
  QUEUES.CONTENT,
  async (job: Job) => {
    if (job.name === AUTOPILOT_SWEEP_JOB) {
      const r = await sweepAutopilot(sweepDeps);
      for (const e of r.errors)
        log.warn('autopilot sweep: item failed', { itemId: e.itemId, err: e.error instanceof Error ? e.error.message : String(e.error) });
      if (r.released || r.advanced) log.info('autopilot sweep', { released: r.released, advanced: r.advanced });
      return;
    }
    const p = job.data as ClassifyPayload & Partial<ResearchPayload & ScriptPayload>;
    const l = log.child({ jobId: p.jobId, correlationId: p.correlationId, name: job.name });
    l.info('job started');
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const onFinalFailure = async (e: unknown) => {
      if (!lastAttempt) return;
      const what =
        ({ classify: 'Understanding the idea', research: 'Research', script: 'Writing the script', autopilot: 'Auto mode' } as Record<string, string>)[
          job.name
        ] ?? 'A step';
      const itemId =
        job.name === 'research'
          ? (await db.researchReport.findUnique({ where: { id: (p as ResearchPayload).reportId }, select: { contentItemId: true } }))?.contentItemId
          : p.entityId;
      if (itemId) await stopOrRetry(autopilotDeps, itemId, p.ownerId, what, e);
    };
    await trackJob(db, p.jobId, p.ownerId, async (ctx) => {
      if (job.name === 'classify') {
        await classify(p, ctx);
        return kickAutopilot(p.entityId, p.ownerId, p.correlationId);
      }
      if (job.name === 'autopilot') {
        const r = await runAutopilot((p as AutopilotPayload).entityId, autopilotDeps, { retry: (p as AutopilotPayload).retry === true });
        l.info('autopilot', { itemId: p.entityId, action: r.action });
        await ctx.progress(100, r.action === 'stopped' ? 'Auto mode stopped' : `Auto mode: ${r.action}`);
        return;
      }
      if (job.name === 'research') return void (await trackResearch(reports, (p as ResearchPayload).reportId, () => research(p as ResearchPayload, ctx)));
      if (job.name === 'script') {
        await script(p as ScriptPayload, ctx);
        return kickAutopilot(p.entityId, p.ownerId, p.correlationId);
      }
      throw new Error(`Unknown job ${job.name}`);
    }).catch(async (e: unknown) => {
      await onFinalFailure(e).catch((err: Error) => l.warn('could not record auto mode stop', { err: err.message }));
      throw e;
    });
    // Research hands the facts to the fact check, which wakes auto mode when it ends. Wake it here
    // too, after this job is recorded as finished: a fact check that ended first saw research still
    // running and waited for a wake-up that would otherwise never come.
    if (job.name === 'research') {
      const report = await db.researchReport.findUnique({ where: { id: (p as ResearchPayload).reportId }, select: { contentItemId: true } });
      if (report) await kickAutopilot(report.contentItemId, p.ownerId, p.correlationId);
    }
    l.info('job finished');
  },
  redis,
  cfg.CONTENT_WORKER_CONCURRENCY,
);
// Every minute: wake auto items a missed message left waiting, and release steps whose worker died.
void scheduleRepeating(QUEUES.CONTENT, 'autopilot-sweep', AUTOPILOT_SWEEP_JOB, cfg.AUTOPILOT_SWEEP_INTERVAL_SEC * 1000, redis).catch((err: Error) =>
  log.warn('could not schedule the auto-mode sweep', { err: err.message }),
);
log.info('content worker ready', { concurrency: cfg.CONTENT_WORKER_CONCURRENCY, search: search.name });
