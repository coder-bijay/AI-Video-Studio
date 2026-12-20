import {
  HttpStatus,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  LOST_STEP_MESSAGE,
  releaseLostJobs,
  type ContentItem,
  type PrismaClient,
} from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { isTemporary, TEMPORARY_MARK } from '@uvs/queue';
import {
  briefIssues,
  generateMediaSchema,
  generateScriptsSchema,
  presetForAspect,
  renderVideoSchema,
  rhythmOf,
} from '@uvs/validation';
import { AppError } from '../common/errors.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { ContentItemsService, readBrief } from '../content-items/content-items.service.js';
import { QueueService } from '../infra/queue.service.js';
import { LOGGER, PRISMA } from '../infra/tokens.js';
import { MEDIA_ENTITY, MediaService, pickVoice } from '../media/media.service.js';
import { SCRIPT_ENTITY, ScriptsService } from '../scripts/scripts.service.js';
import { ResearchService } from '../research/research.service.js';
import { VerificationGateService } from '../verification/verification-gate.service.js';
import { VERIFICATION_ENTITY, VerificationService } from '../verification/verification.service.js';
import { VideosService } from '../videos/videos.service.js';

/**
 * Where an autopilot item stands. Autopilot only takes the steps a person could take with one
 * click (research, claim checks, script, media, render), through the same services and gates; it
 * never approves claims, finalises verification,
 * approves a video or publishes.
 */
export type AutopilotStage =
  'OFF' | 'SCHEDULED' | 'SCRIPT' | 'MEDIA' | 'RENDER' | 'WORKING' | 'WAITING' | 'FAILED' | 'REVIEW';

export interface AutopilotStatus {
  enabled: boolean;
  stage: AutopilotStage;
  message: string;
}

interface Plan extends AutopilotStatus {
  act?: () => Promise<unknown>;
  /** False when the step waits for the person's "continue" instead of the background sweep. */
  auto?: boolean;
}

const ACTIVE = new Set(['QUEUED', 'RUNNING']);
/** A step lost to a dying worker is tried again by itself this many times; then the person decides. */
const LOST_RETRIES = 1;
const AGAIN = 'The last try stopped without finishing, so autopilot tries once more.';
const CLOSED = new Set(['ARCHIVED', 'PUBLISHED', 'APPROVED']);

/** Autopilot's own tries after a temporary failure wait 2, 10, then 30 minutes. */
export const AUTO_RETRY_DELAYS_MIN = [2, 10, 30] as const;

export type RetryDecision = { kind: 'now' } | { kind: 'later'; at: Date } | { kind: 'stop' };

/**
 * Whether autopilot tries a failed step again. `failures` are the step's failures in a row, newest
 * first. Only a temporary failure (a busy or rate-limited provider that outlasted the worker's own
 * tries) is tried again, and at most once per delay; anything else waits for the person.
 */
export function retryDecision(
  failures: readonly { error: string | null; at: Date }[],
  now: Date,
): RetryDecision {
  const last = failures[0];
  if (!last || !isTemporary(last.error)) return { kind: 'stop' };
  const delay = AUTO_RETRY_DELAYS_MIN[failures.length - 1];
  if (delay === undefined) return { kind: 'stop' };
  const at = new Date(last.at.getTime() + delay * 60_000);
  return at <= now ? { kind: 'now' } : { kind: 'later', at };
}

/** The stored error without the temporary mark, for people to read. */
const reason = (error: string | null) => (error ?? 'unknown error').replace(TEMPORARY_MARK, '');

const inMinutes = (at: Date, now: Date) => {
  const min = Math.max(1, Math.ceil((at.getTime() - now.getTime()) / 60_000));
  return `in about ${String(min)} minute${min === 1 ? '' : 's'}`;
};

@Injectable()
export class AutopilotService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly items: ContentItemsService,
    private readonly gate: VerificationGateService,
    private readonly research: ResearchService,
    private readonly verification: VerificationService,
    private readonly scripts: ScriptsService,
    private readonly media: MediaService,
    private readonly videos: VideosService,
    private readonly queues: QueueService,
  ) {}

  onApplicationBootstrap() {
    const sec = this.config.AUTOPILOT_INTERVAL_SEC;
    if (!sec || this.config.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), sec * 1000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const released = await this.releaseLost();
      if (released) this.logger.warn({ released }, 'released steps whose worker stopped');
      const advanced = await this.run();
      if (advanced) this.logger.info({ advanced }, 'autopilot advanced items');
    } catch (err) {
      this.logger.warn({ err }, 'autopilot sweep failed');
    } finally {
      this.running = false;
    }
  }

  /**
   * One sweep over every autopilot item, a page at a time. Items waiting for a person (for example
   * at review) never change, so a single "oldest N" page would starve newer items behind them.
   * Returns how many took a step.
   */
  async run(pageSize = 50, maxItems = 2000): Promise<number> {
    let advanced = 0;
    let seen = 0;
    let cursor: string | undefined;
    while (seen < maxItems) {
      const items = await this.prisma.contentItem.findMany({
        where: {
          brief: { path: ['autopilot'], equals: true },
          status: { notIn: [...CLOSED] as ContentItem['status'][] },
        },
        orderBy: { id: 'asc' },
        take: pageSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const item of items) {
        try {
          if ((await this.step(item)).acted) advanced++;
        } catch (err) {
          this.logger.warn({ err, contentItemId: item.id }, 'autopilot step failed');
        }
      }
      seen += items.length;
      if (items.length < pageSize) break;
      cursor = items[items.length - 1]?.id;
    }
    return advanced;
  }

  /** Fails steps no queue holds any more, so they can be tried again (see releaseLostJobs). */
  async releaseLost(now = new Date()): Promise<number> {
    const held = await this.queues.heldGenerationJobIds();
    return held ? releaseLostJobs(this.prisma, held, now) : 0;
  }

  async status(ownerId: string, itemId: string): Promise<AutopilotStatus> {
    const { enabled, stage, message } = await this.plan(await this.items.get(ownerId, itemId));
    return { enabled, stage, message };
  }

  /** Take the next step now (the "continue" button), then report where the item stands. */
  async advance(ownerId: string, itemId: string): Promise<AutopilotStatus> {
    const item = await this.items.get(ownerId, itemId);
    await this.step(item, true);
    return this.status(ownerId, itemId);
  }

  private async step(item: ContentItem, byPerson = false): Promise<{ acted: boolean }> {
    const p = await this.plan(item);
    if (!p.enabled || !p.act || (p.auto === false && !byPerson)) return { acted: false };
    try {
      await p.act();
      this.logger.info({ contentItemId: item.id, stage: p.stage }, 'autopilot step');
      return { acted: true };
    } catch (err) {
      // A gate or a missing input: wait for the person. Anything else is logged by the caller.
      if (err instanceof AppError) return { acted: false };
      throw err;
    }
  }

  /** A step's failed jobs in a row, newest first (stops at the first one that did not fail). */
  private async jobFailures(ownerId: string, entityType: string, entityId: string) {
    const jobs = await this.prisma.generationJob.findMany({
      where: { ownerId, entityType, entityId },
      orderBy: { createdAt: 'desc' },
      take: AUTO_RETRY_DELAYS_MIN.length + 1,
    });
    const run = [];
    for (const j of jobs) {
      if (j.status !== 'FAILED') break;
      run.push({ error: j.error, at: j.finishedAt ?? j.updatedAt });
    }
    return run;
  }

  /** The plan for a failed step: try it again now, say when it will be tried, or ask the person. */
  private retryOrStop(
    enabled: boolean,
    failures: { error: string | null; at: Date }[],
    what: string,
    where: string,
    act: () => Promise<unknown>,
  ): Plan {
    const now = new Date();
    const d = retryDecision(failures, now);
    const why = reason(failures[0]?.error ?? null);
    if (d.kind === 'now')
      return { enabled, stage: 'WORKING', message: `Trying ${what} again…`, act };
    if (d.kind === 'later')
      return {
        enabled,
        stage: 'WAITING',
        message: `${why}. This usually passes: autopilot tries ${what} again by itself ${inMinutes(d.at, now)}.`,
      };
    const tried = isTemporary(failures[0]?.error)
      ? ' Autopilot already tried again several times.'
      : '';
    return {
      enabled,
      stage: 'FAILED',
      message: `${what.charAt(0).toUpperCase()}${what.slice(1)} could not be made: ${why}.${tried} Try again from the ${where}.`,
    };
  }

  /**
   * Before the script of a factual video: autopilot runs research and the automatic claim checks
   * itself, as a person would with "Start research" and "Extract and verify claims". Approving
   * claims and finalising verification stay with the person: they are signed with their name.
   */
  private async factPlan(item: ContentItem, enabled: boolean): Promise<Plan> {
    const ownerId = item.ownerId;
    const report = await this.prisma.researchReport.findFirst({
      where: { ownerId, contentItemId: item.id },
      orderBy: { createdAt: 'desc' },
    });
    const startResearch = () =>
      this.research.start(ownerId, item.id, { extraQueries: [], sourceUrls: [] });
    if (!report)
      return {
        enabled,
        stage: 'SCRIPT',
        message: 'Next: research the facts this video will state.',
        act: startResearch,
      };
    if (report.status === 'QUEUED' || report.status === 'RUNNING')
      return { enabled, stage: 'WORKING', message: 'Researching the facts…' };
    if (report.status !== 'COMPLETED')
      return {
        enabled,
        stage: 'FAILED',
        message: 'Research could not finish. Run it again from the Overview page.',
      };
    const check = await this.prisma.generationJob.findFirst({
      where: { ownerId, entityType: VERIFICATION_ENTITY, entityId: report.id },
      orderBy: { createdAt: 'desc' },
    });
    if (check && ACTIVE.has(check.status))
      return { enabled, stage: 'WORKING', message: 'Checking the claims against the sources…' };
    if (!check)
      return {
        enabled,
        stage: 'SCRIPT',
        message: 'Next: check the claims against the sources.',
        act: () => this.verification.start(ownerId, report.id),
      };
    return {
      enabled,
      stage: 'WAITING',
      message:
        'Waiting for you: approve or remove the claims on the Overview page and press Finalise verification; then autopilot writes the script.',
    };
  }

  /** The item's next step, held back until its start time unless a person starts it sooner. */
  private async plan(item: ContentItem): Promise<Plan> {
    const next = await this.nextStep(item);
    const { startAt } = readBrief(item.brief);
    if (!next.enabled || !next.act || !startAt || Date.parse(startAt) <= Date.now()) return next;
    const where = { ownerId: item.ownerId, contentItemId: item.id };
    const started =
      (await this.prisma.script.count({ where })) +
      (await this.prisma.researchReport.count({ where })) +
      (await this.prisma.generationJob.count({
        where: { ownerId: item.ownerId, entityType: SCRIPT_ENTITY, entityId: item.id },
      }));
    if (started) return next;
    return {
      ...next,
      stage: 'SCHEDULED',
      message: 'Planned: autopilot makes this video by itself at its start time.',
      auto: false,
    };
  }

  private async nextStep(item: ContentItem): Promise<Plan> {
    const ownerId = item.ownerId;
    const brief = readBrief(item.brief);
    const enabled = brief.autopilot;
    if (!enabled) return { enabled, stage: 'OFF', message: 'Autopilot is off for this item.' };
    if (CLOSED.has(item.status))
      return { enabled, stage: 'REVIEW', message: 'Nothing left for autopilot to do.' };

    const scriptJob = await this.prisma.generationJob.findFirst({
      where: { ownerId, entityType: SCRIPT_ENTITY, entityId: item.id },
      orderBy: { createdAt: 'desc' },
    });
    if (scriptJob && ACTIVE.has(scriptJob.status))
      return { enabled, stage: 'WORKING', message: 'Writing the script…' };

    const script = await this.prisma.script.findFirst({
      where: { ownerId, contentItemId: item.id },
      orderBy: { createdAt: 'asc' },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const version = script?.versions[0];
    if (!version) {
      if (
        scriptJob?.status === 'FAILED' &&
        scriptJob.error === LOST_STEP_MESSAGE &&
        (await this.lostJobs(SCRIPT_ENTITY, [item.id])) <= LOST_RETRIES
      )
        return {
          enabled,
          stage: 'SCRIPT',
          message: `${AGAIN} Next: write the script.`,
          act: () => this.scripts.generate(ownerId, item.id, generateScriptsSchema.parse({})),
        };
      if (scriptJob?.status === 'FAILED')
        return this.retryOrStop(
          enabled,
          await this.jobFailures(ownerId, SCRIPT_ENTITY, item.id),
          'the script',
          'script studio',
          () => this.scripts.generate(ownerId, item.id, generateScriptsSchema.parse({})),
        );
      const missing = briefIssues(item.mode, brief)[0];
      if (missing) return { enabled, stage: 'WAITING', message: missing.message };
      try {
        await this.gate.assertAllowed(ownerId, item.id);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        return this.factPlan(item, enabled);
      }
      return {
        enabled,
        stage: 'SCRIPT',
        message: 'Next: write the script.',
        act: () => this.scripts.generate(ownerId, item.id, generateScriptsSchema.parse({})),
      };
    }
    if (!version.traceable)
      return {
        enabled,
        stage: 'WAITING',
        message: 'Waiting for you: the script has issues to fix before media can be made.',
      };

    // Once a video is ready to review, edits to the script do not start new renders on their own:
    // the person continues when they are done editing (no surprise provider costs).
    const earlier = await this.prisma.video.count({
      where: {
        ownerId,
        contentItemId: item.id,
        status: 'READY',
        scriptVersionId: { not: version.id },
      },
    });
    const auto = earlier === 0;
    const changed = 'The script changed since the last video. Continue when you are done editing';

    const mediaJob = await this.prisma.generationJob.findFirst({
      where: { ownerId, entityType: MEDIA_ENTITY, entityId: version.id },
      orderBy: { createdAt: 'desc' },
    });
    if (mediaJob && ACTIVE.has(mediaJob.status))
      return { enabled, stage: 'WORKING', message: 'Making narration, visuals and subtitles…' };
    const makeMedia = async () => {
      const { voices } = await this.media.voices();
      const voice = pickVoice(voices, version.language, item.mode === 'KIDS_RHYME');
      if (!voice)
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'NO_VOICE', 'No voice is available');
      return this.media.generate(
        ownerId,
        version.id,
        generateMediaSchema.parse({ voiceId: voice.id }),
      );
    };
    const mediaAgain =
      mediaJob?.status === 'FAILED' &&
      mediaJob.error === LOST_STEP_MESSAGE &&
      (await this.lostJobs(MEDIA_ENTITY, [version.id])) <= LOST_RETRIES;
    if (mediaJob?.status === 'FAILED' && !mediaAgain)
      return this.retryOrStop(
        enabled,
        await this.jobFailures(ownerId, MEDIA_ENTITY, version.id),
        'the media',
        'media studio',
        makeMedia,
      );
    if (!mediaJob || mediaAgain)
      return {
        enabled,
        stage: 'MEDIA',
        message: mediaAgain
          ? `${AGAIN} Next: make narration, visuals and subtitles.`
          : auto
            ? 'Next: make narration, visuals and subtitles.'
            : `${changed}.`,
        auto,
        act: makeMedia,
      };

    const video = await this.prisma.video.findFirst({
      where: { ownerId, scriptVersionId: version.id },
      orderBy: { revision: 'desc' },
    });
    // A reference edit (P24-03) also sets the frame: a 9:16 reference gives a 9:16 video.
    const refId = brief.reference.assetId;
    const ref = refId
      ? await this.prisma.asset.findFirst({
          where: { id: refId, ownerId, deletedAt: null, kind: 'VIDEO' },
          select: { metadata: true },
        })
      : null;
    const refAspect = ref ? rhythmOf(ref.metadata).rhythm?.aspect : undefined;
    const output = refAspect ? presetForAspect(refAspect) : null;
    const render = () =>
      this.videos.render(ownerId, version.id, renderVideoSchema.parse(output ? { output } : {}));
    if (!video)
      return {
        enabled,
        stage: 'RENDER',
        message: auto ? 'Next: render the video.' : `${changed}.`,
        auto,
        act: render,
      };
    if (
      video.status === 'FAILED' &&
      video.error === LOST_STEP_MESSAGE &&
      (await this.prisma.video.count({
        where: { ownerId, scriptVersionId: version.id, error: LOST_STEP_MESSAGE },
      })) <= LOST_RETRIES
    )
      return {
        enabled,
        stage: 'RENDER',
        message: `${AGAIN} Next: render the video.`,
        act: render,
      };
    if (video.status === 'FAILED') {
      const recent = await this.prisma.video.findMany({
        where: { ownerId, scriptVersionId: version.id },
        orderBy: { revision: 'desc' },
        take: AUTO_RETRY_DELAYS_MIN.length + 1,
      });
      const failed = [];
      for (const v of recent) {
        if (v.status !== 'FAILED') break;
        failed.push(v);
      }
      // When each render failed: its job's finish time (the video row has only its start).
      const jobs = await this.prisma.generationJob.findMany({
        where: { ownerId, id: { in: failed.flatMap((v) => v.generationJobId ?? []) } },
        select: { id: true, finishedAt: true, updatedAt: true },
      });
      const endOf = new Map(jobs.map((j) => [j.id, j.finishedAt ?? j.updatedAt]));
      const failures = failed.map((v) => ({
        error: v.error,
        at: (v.generationJobId && endOf.get(v.generationJobId)) || v.createdAt,
      }));
      return this.retryOrStop(enabled, failures, 'the video', 'video studio', render);
    }
    if (video.status !== 'READY')
      return { enabled, stage: 'WORKING', message: 'Rendering the video…' };
    return {
      enabled,
      stage: 'REVIEW',
      message: 'Ready for your review. Approving and publishing are always up to you.',
    };
  }

  private lostJobs(entityType: string, entityIds: string[]): Promise<number> {
    return this.prisma.generationJob.count({
      where: { entityType, entityId: { in: entityIds }, error: LOST_STEP_MESSAGE },
    });
  }
}
