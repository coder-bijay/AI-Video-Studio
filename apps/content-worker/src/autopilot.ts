/**
 * Auto mode ("autopilot"): runs a video idea from classification to review without the owner
 * pressing each button. It is kicked after every step finishes, looks at where the idea is, and
 * starts the next step. It never weakens a rule the manual path enforces:
 *
 *   - Facts: with fact check off (the default) the script is written straight away, the AI stating only
 *     well-known facts (CAREFUL_FACT_RULES). With fact check on, only claims that the verification
 *     policy already marked VERIFIED are used. The facts follow the request (the count it asks
 *     for, the facts it states, a pasted script's own sentences) and every search names its subject.
 *     When fewer than half of the facts found a source, fewer than the prompt asked for, or a fact
 *     the request states is unbacked, research runs once more, deeper (every fact searched on its own). Anything still not backed (unverified, contradicted, needs a human) is LEFT OUT,
 *     never approved; each omission is recorded as a SYSTEM review. A factual video with no backed
 *     fact first gets one fresh research round (new facts, new search); only then does it stop.
 *   - A step that fails for a passing reason (AI busy, per-minute or daily limit, dropped
 *     connection) is retried by itself later instead of waiting for the owner (`stopOrRetry`).
 *   - The script gate is evaluated exactly as in the API and the script worker.
 *   - Safety: the owner attests when choosing auto mode; without it, auto mode stops.
 *   - It stops at review: approval (and any posting) is always the owner's own action.
 *
 * `autoStage` doubles as a lock: each step is claimed with a conditional update, so a duplicate
 * kick never starts the same step twice. "stopped" ends auto mode until the owner resumes it.
 */
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@avs/database';
import { AUTO_RETRY_MARK, RETRY_NOTE, retryDelayMs, retryWait, type JobMap } from '@avs/queue';
import type { ContentType, Language } from '@avs/shared-types';
import { requestedFactCount } from '@avs/ai-core';
import { evaluateScriptGate, needsFactualSupport, POLICY_VERSION } from '@avs/verification-core';

type StartableJob = 'classify' | 'research' | 'script' | 'produce';
type JobTypeFor = { classify: 'CLASSIFY'; research: 'RESEARCH'; script: 'SCRIPT'; produce: 'PRODUCE' };
type Extra<N extends StartableJob> = Omit<JobMap[N], 'schemaVersion' | 'correlationId' | 'ownerId' | 'entityId' | 'jobId'>;

export interface AutopilotDeps {
  db: PrismaClient;
  /** Records a GenerationJob and enqueues the job. */
  start<N extends StartableJob>(name: N, type: JobTypeFor[N], ownerId: string, entity: { type: string; id: string }, extra: Extra<N>): Promise<void>;
  /** Enqueues an autopilot run after `delayMs` that resumes a retryable stop (records it with AUTO_RETRY_MARK). */
  scheduleRetry(ownerId: string, itemId: string, delayMs: number): Promise<void>;
}

/** autoStage of the one fresh research round when no fact found a source. */
export const FRESH_RESEARCH = 'research-fresh';

/**
 * A step failed for good (its own retries used up). A passing failure is retried by itself later;
 * anything else stops auto mode with the reason and what the owner can do.
 */
export async function stopOrRetry(deps: AutopilotDeps, itemId: string, ownerId: string, what: string, error: unknown): Promise<AutopilotResult> {
  const { db } = deps;
  const item = await db.contentItem.findUnique({ where: { id: itemId }, select: { mode: true } });
  if (item?.mode !== 'AUTO') return { action: 'none' };
  const message = error instanceof Error ? error.message.slice(0, 300) : 'unknown error';
  const retries = await db.generationJob.count({
    where: {
      type: 'AUTOPILOT',
      entityType: 'ContentItem',
      entityId: itemId,
      provider: AUTO_RETRY_MARK,
      createdAt: { gte: new Date(Date.now() - 24 * 3600_000) },
    },
  });
  const delay = retryDelayMs(error, retries);
  const reason =
    delay === null
      ? `${what} did not finish: ${message.replace(/\.$/, '')}. Fix or retry it in that step, or press “Continue automatically” to try again.`
      : `${what} did not finish: ${message.replace(/\.$/, '')}. ${retryWait(delay)} — nothing to do. Or press “Continue automatically” to try now.`;
  await db.contentItem.updateMany({ where: { id: itemId, mode: 'AUTO' }, data: { autoStage: AUTO_STOPPED, autoError: reason } });
  if (delay !== null) await deps.scheduleRetry(ownerId, itemId, delay);
  return { action: 'stopped', reason };
}

export interface AutopilotOptions {
  /** A scheduled automatic retry: resumes a stop that is waiting for it (never one the owner must fix). */
  retry?: boolean;
}

export type AutopilotResult =
  { action: 'none' | 'waiting' | 'review' } | { action: 'classify' | 'research' | 'script' | 'produce'; id: string } | { action: 'stopped'; reason: string };

export const AUTO_STOPPED = 'stopped';
/** autoStage of the one deeper research round per run. */
export const DEEPER_RESEARCH = 'research-deeper';
const LEFT_OUT = 'Auto mode: left out of the script because no source backed it. Add a source and approve it to use it.';

export async function runAutopilot(itemId: string, deps: AutopilotDeps, opts: AutopilotOptions = {}): Promise<AutopilotResult> {
  const { db } = deps;
  if (opts.retry) {
    // Only a stop that promised a retry is resumed; the owner may have resumed or changed it meanwhile.
    await db.contentItem.updateMany({
      where: { id: itemId, mode: 'AUTO', autoStage: AUTO_STOPPED, autoError: { contains: RETRY_NOTE } },
      data: { autoStage: null, autoError: null },
    });
  }
  const item = await db.contentItem.findUnique({
    where: { id: itemId },
    select: {
      id: true,
      mode: true,
      status: true,
      contentType: true,
      languages: true,
      autoStage: true,
      safetyChecked: true,
      factCheck: true,
      prompt: true,
      ownScript: true,
      project: { select: { ownerId: true } },
    },
  });
  if (!item || item.mode !== 'AUTO' || item.autoStage === AUTO_STOPPED) return { action: 'none' };
  const ownerId = item.project.ownerId;
  const language = (item.languages[0] ?? 'en') as Language;

  const stop = async (reason: string): Promise<AutopilotResult> => {
    await db.contentItem.update({ where: { id: item.id }, data: { autoStage: AUTO_STOPPED, autoError: reason } });
    return { action: 'stopped', reason };
  };
  /** Claims a step: true only for the first caller while that step has not started yet. */
  const claim = async (step: string) =>
    (
      await db.contentItem.updateMany({
        where: { id: item.id, mode: 'AUTO', OR: [{ autoStage: null }, { autoStage: { notIn: [step, AUTO_STOPPED] } }] },
        data: { autoStage: step, autoError: null },
      })
    ).count === 1;

  const startScript = async (reportId?: string): Promise<AutopilotResult> => {
    if (!(await claim('script'))) return { action: 'none' };
    await deps.start('script', 'SCRIPT', ownerId, { type: 'ContentItem', id: item.id }, { language, ...(reportId ? { reportId } : {}) });
    return { action: 'script', id: item.id };
  };

  switch (item.status) {
    case 'DRAFT': {
      // Still being understood (first run, or after the owner answered a question): classify kicks us again.
      const classifying = await db.generationJob.count({
        where: { entityType: 'ContentItem', entityId: item.id, type: 'CLASSIFY', status: { in: ['QUEUED', 'RUNNING'] } },
      });
      if (classifying) return { action: 'waiting' };
      // Never understood (classification failed): try again.
      if (!item.contentType) {
        if (!(await claim('classify'))) return { action: 'none' };
        await deps.start('classify', 'CLASSIFY', ownerId, { type: 'ContentItem', id: item.id }, {});
        return { action: 'classify', id: item.id };
      }
      return stop('The AI needs a little more detail about your idea. Answer its question in the Idea step, then press “Continue automatically”.');
    }

    case 'CLASSIFIED': {
      // Research failed after its retries (the item went back to CLASSIFIED): say so instead of waiting.
      if (item.autoStage === 'research') {
        const last = await db.researchReport.findFirst({ where: { contentItemId: item.id }, orderBy: { createdAt: 'desc' } });
        if (last?.status === 'FAILED') return stopOrRetry(deps, item.id, ownerId, 'Research', new Error(last.error ?? 'unknown error'));
      }
      if (!item.safetyChecked) return stop('Tick the safety review in the Fact-check step, then press “Continue automatically”.');
      // Facts not checked against sources (the default), or fiction: straight to the script.
      if (!item.factCheck || !needsFactualSupport((item.contentType ?? 'FACTUAL') as ContentType)) return startScript();
      if (!(await claim('research'))) return { action: 'none' };
      const report = await db.researchReport.create({ data: { contentItemId: item.id, status: 'PENDING' } });
      await db.contentItem.update({ where: { id: item.id }, data: { status: 'RESEARCHING' } });
      await deps.start('research', 'RESEARCH', ownerId, { type: 'ResearchReport', id: report.id }, { reportId: report.id });
      return { action: 'research', id: report.id };
    }

    case 'VERIFYING':
    case 'RESEARCHING': {
      if (!item.factCheck) {
        // Fact check was switched off during research: let a running round finish, then write.
        const reports = (await db.researchReport.findMany({ where: { contentItemId: item.id }, select: { id: true } })).map((r) => r.id);
        const running = await db.generationJob.count({
          where: { type: { in: ['RESEARCH', 'VERIFY'] }, status: { in: ['QUEUED', 'RUNNING'] }, entityType: 'ResearchReport', entityId: { in: reports } },
        });
        return running ? { action: 'waiting' } : startScript();
      }
      const report = await db.researchReport.findFirst({ where: { contentItemId: item.id }, orderBy: { createdAt: 'desc' } });
      if (!report) return stop('No research was found for this idea. Open the Fact-check step and run research.');
      if (report.status === 'FAILED') return stopOrRetry(deps, item.id, ownerId, 'Research', new Error(report.error ?? 'unknown error'));
      if (report.status !== 'AWAITING_REVIEW' || item.status !== 'VERIFYING') return { action: 'waiting' };
      const busy = await db.generationJob.count({
        where: { entityType: 'ResearchReport', entityId: report.id, type: { in: ['RESEARCH', 'VERIFY'] }, status: { in: ['QUEUED', 'RUNNING'] } },
      });
      if (busy) return { action: 'waiting' };
      // Too few facts backed: one more, deeper round on the same report before leaving facts out.
      if (item.autoStage !== DEEPER_RESEARCH && (await needsDeeperResearch(db, report.id, item.ownScript ? null : requestedFactCount(item.prompt))) && (await claim(DEEPER_RESEARCH))) {
        await db.researchReport.update({ where: { id: report.id }, data: { status: 'PENDING' } });
        await db.contentItem.update({ where: { id: item.id }, data: { status: 'RESEARCHING' } });
        await deps.start('research', 'RESEARCH', ownerId, { type: 'ResearchReport', id: report.id }, { reportId: report.id, deeper: true });
        return { action: 'research', id: report.id };
      }
      // Still nothing backed after the deeper round: one fresh round (facts found again, new search).
      if (
        item.contentType === 'FACTUAL' &&
        item.autoStage !== FRESH_RESEARCH &&
        (await noFactBacked(db, report.id)) &&
        (await db.researchReport.count({ where: { contentItemId: item.id } })) < 2 &&
        (await claim(FRESH_RESEARCH))
      ) {
        const fresh = await db.researchReport.create({ data: { contentItemId: item.id, status: 'PENDING' } });
        await db.contentItem.update({ where: { id: item.id }, data: { status: 'RESEARCHING' } });
        await deps.start('research', 'RESEARCH', ownerId, { type: 'ResearchReport', id: fresh.id }, { reportId: fresh.id });
        return { action: 'research', id: fresh.id };
      }
      const outcome = await settleFacts(db, item.id, report.id, (item.contentType ?? 'FACTUAL') as ContentType, item.safetyChecked);
      if (!outcome.ok) return stop(outcome.reason);
      return startScript(report.id);
    }

    case 'READY_FOR_SCRIPT': {
      const report = await db.researchReport.findFirst({ where: { contentItemId: item.id, status: 'FINALIZED' }, orderBy: { createdAt: 'desc' } });
      return startScript(report?.id);
    }

    case 'PRODUCING':
    case 'SCRIPTED': {
      if (item.status === 'PRODUCING') {
        // Only reached after a stop and resume: a produce or render job still running finishes on its own.
        const videoIds = (await db.video.findMany({ where: { scriptVersion: { script: { contentItemId: item.id } } }, select: { id: true } })).map((v) => v.id);
        const busy = await db.generationJob.count({
          where: {
            status: { in: ['QUEUED', 'RUNNING'] },
            OR: [
              { type: 'PRODUCE', entityId: item.id },
              { type: 'RENDER', entityId: { in: videoIds } },
            ],
          },
        });
        if (busy) return { action: 'waiting' };
      }
      const version = await db.scriptVersion.findFirst({
        where: { script: { contentItemId: item.id }, language, status: { not: 'SUPERSEDED' } },
        orderBy: { version: 'desc' },
      });
      if (!version) return stop('The script could not be found. Open the Script step and write it again.');
      if (!(await claim('produce'))) return { action: 'none' };
      await deps.start('produce', 'PRODUCE', ownerId, { type: 'ContentItem', id: item.id }, { scriptVersionId: version.id });
      return { action: 'produce', id: version.id };
    }

    case 'IN_REVIEW':
      await claim('review');
      return { action: 'review' };

    default:
      return { action: 'waiting' };
  }
}

/** True when there are factual claims and none of them is VERIFIED. */
async function noFactBacked(db: PrismaClient, reportId: string): Promise<boolean> {
  const factual = await db.factClaim.findMany({ where: { reportId, removed: false, type: { not: 'CREATIVE' } }, select: { status: true } });
  return factual.length > 0 && factual.every((c) => c.status !== 'VERIFIED');
}

/**
 * True when a deeper search may find what the request needs: under half of the facts are backed,
 * fewer are backed than the prompt asked for ("5 facts about…"), or a fact the request itself
 * states or asks for (mandatory) is still unbacked.
 */
export async function needsDeeperResearch(db: PrismaClient, reportId: string, wanted: number | null = null): Promise<boolean> {
  const factual = await db.factClaim.findMany({
    where: { reportId, removed: false, type: { not: 'CREATIVE' } },
    select: { status: true, mandatory: true },
  });
  return deeperNeeded(factual, wanted);
}

export function deeperNeeded(factual: readonly { status: string; mandatory: boolean }[], wanted: number | null): boolean {
  if (!factual.length) return false;
  const backed = factual.filter((c) => c.status === 'VERIFIED').length;
  if (backed * 2 < factual.length) return true;
  if (wanted && backed < Math.min(wanted, factual.length)) return true;
  // "mandatory" defaults to true when the AI leaves it out; it only means "the request states or asks
  // for this" when the AI actually told some facts apart from others.
  const told = factual.some((c) => c.mandatory) && factual.some((c) => !c.mandatory);
  return told && factual.some((c) => c.mandatory && c.status !== 'VERIFIED');
}

/**
 * Keeps VERIFIED facts, leaves every other factual claim out (recorded as a SYSTEM review), checks
 * the script gate, then freezes the report exactly as the API's "lock the facts" does.
 */
export async function settleFacts(
  db: PrismaClient,
  itemId: string,
  reportId: string,
  contentType: ContentType,
  safetyChecked: boolean,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const claims = await db.factClaim.findMany({ where: { reportId, removed: false } });
  const factual = claims.filter((c) => c.type !== 'CREATIVE');
  const backed = factual.filter((c) => c.status === 'VERIFIED');
  const leaveOut = factual.filter((c) => c.status !== 'VERIFIED');
  if (contentType === 'FACTUAL' && factual.length > 0 && backed.length === 0) {
    return {
      ok: false,
      reason: `None of the ${factual.length} facts could be backed by a source, so there is nothing true to say yet. Open the Fact-check step to add sources, then press “Continue automatically”.`,
    };
  }

  const gate = evaluateScriptGate({
    contentType,
    reportFinalized: true,
    snapshotId: 'pending',
    safetyChecksPassed: safetyChecked,
    claims: claims.map((c) => ({
      id: c.id,
      text: c.text,
      type: c.type,
      status: c.status,
      mandatory: c.mandatory,
      removed: leaveOut.some((x) => x.id === c.id),
      riskLevel: c.riskLevel,
      hasHumanDecision: false,
    })),
  });
  if (!gate.allowed) return { ok: false, reason: `${gate.blockers[0]!.reason} Fix it in the Fact-check step, then press “Continue automatically”.` };

  await db.$transaction([
    ...leaveOut.flatMap((c) => [
      db.verificationReview.create({
        data: {
          claimId: c.id,
          reviewerType: 'SYSTEM',
          decision: 'REMOVE',
          resultingStatus: c.status,
          rationale: LEFT_OUT,
          policyVersion: POLICY_VERSION,
          sourcesConsidered: [],
        },
      }),
      db.factClaim.update({ where: { id: c.id }, data: { removed: true } }),
    ]),
  ]);

  const frozen = await db.factClaim.findMany({ where: { reportId }, include: { evidence: { include: { source: true } }, reviews: true } });
  const snapshotId = randomUUID();
  const finalized = await db.researchReport.updateMany({
    where: { id: reportId, status: { not: 'FINALIZED' } },
    data: {
      status: 'FINALIZED',
      snapshotId,
      policyVersion: POLICY_VERSION,
      completedAt: new Date(),
      snapshot: JSON.parse(JSON.stringify({ snapshotId, policyVersion: POLICY_VERSION, takenAt: new Date(), claims: frozen, lockedBy: 'auto-mode' })),
    },
  });
  if (finalized.count) await db.contentItem.update({ where: { id: itemId }, data: { status: 'READY_FOR_SCRIPT' } });
  return { ok: true };
}
