import {
  HttpStatus,
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { ContentItem, PrismaClient } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import {
  briefIssues,
  generateMediaSchema,
  generateScriptsSchema,
  renderVideoSchema,
} from '@uvs/validation';
import { AppError } from '../common/errors.js';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { ContentItemsService, readBrief } from '../content-items/content-items.service.js';
import { LOGGER, PRISMA } from '../infra/tokens.js';
import { MEDIA_ENTITY, MediaService, pickVoice } from '../media/media.service.js';
import { SCRIPT_ENTITY, ScriptsService } from '../scripts/scripts.service.js';
import { VerificationGateService } from '../verification/verification-gate.service.js';
import { VideosService } from '../videos/videos.service.js';

/**
 * Where an autopilot item stands. Autopilot only takes the steps a person could take with one
 * click (script, media, render), through the same services and gates; it never verifies claims,
 * approves a video or publishes.
 */
export type AutopilotStage =
  'OFF' | 'SCRIPT' | 'MEDIA' | 'RENDER' | 'WORKING' | 'WAITING' | 'FAILED' | 'REVIEW';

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
const CLOSED = new Set(['ARCHIVED', 'PUBLISHED', 'APPROVED']);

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
    private readonly scripts: ScriptsService,
    private readonly media: MediaService,
    private readonly videos: VideosService,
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

  private async plan(item: ContentItem): Promise<Plan> {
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
      if (scriptJob?.status === 'FAILED')
        return {
          enabled,
          stage: 'FAILED',
          message: `The script could not be written: ${scriptJob.error ?? 'unknown error'}. Try again from the script studio.`,
        };
      const missing = briefIssues(item.mode, brief)[0];
      if (missing) return { enabled, stage: 'WAITING', message: missing.message };
      try {
        await this.gate.assertAllowed(ownerId, item.id);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        return {
          enabled,
          stage: 'WAITING',
          message: item.contentType
            ? 'Waiting for you: research and verify the factual claims, then autopilot writes the script.'
            : 'Waiting for you: start research on this idea. It is checked for factual claims, and those are verified before any script is written.',
        };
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
    if (mediaJob?.status === 'FAILED')
      return {
        enabled,
        stage: 'FAILED',
        message: `Media could not be made: ${mediaJob.error ?? 'unknown error'}. Try again from the media studio.`,
      };
    if (!mediaJob)
      return {
        enabled,
        stage: 'MEDIA',
        message: auto ? 'Next: make narration, visuals and subtitles.' : `${changed}.`,
        auto,
        act: async () => {
          const { voices } = await this.media.voices();
          const voice = pickVoice(voices, version.language, item.mode === 'KIDS_RHYME');
          if (!voice)
            throw new AppError(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'NO_VOICE',
              'No voice is available',
            );
          return this.media.generate(
            ownerId,
            version.id,
            generateMediaSchema.parse({ voiceId: voice.id }),
          );
        },
      };

    const video = await this.prisma.video.findFirst({
      where: { ownerId, scriptVersionId: version.id },
      orderBy: { revision: 'desc' },
    });
    if (!video)
      return {
        enabled,
        stage: 'RENDER',
        message: auto ? 'Next: render the video.' : `${changed}.`,
        auto,
        act: () => this.videos.render(ownerId, version.id, renderVideoSchema.parse({})),
      };
    if (video.status === 'FAILED')
      return {
        enabled,
        stage: 'FAILED',
        message: `The render failed: ${video.error ?? 'unknown error'}. Try again from the video studio.`,
      };
    if (video.status !== 'READY')
      return { enabled, stage: 'WORKING', message: 'Rendering the video…' };
    return {
      enabled,
      stage: 'REVIEW',
      message: 'Ready for your review. Approving and publishing are always up to you.',
    };
  }
}
