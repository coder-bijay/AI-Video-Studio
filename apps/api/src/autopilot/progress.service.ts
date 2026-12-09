import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@uvs/database';
import { ContentItemsService } from '../content-items/content-items.service.js';
import { PRISMA } from '../infra/tokens.js';
import { MEDIA_ENTITY } from '../media/media.service.js';
import { SCRIPT_ENTITY } from '../scripts/scripts.service.js';
import { VerificationGateService } from '../verification/verification-gate.service.js';

export type StepKey = 'research' | 'verify' | 'script' | 'media' | 'video' | 'review' | 'publish';
/**
 * done: finished. working: running in the background. blocked: needs the person (a failure or an
 * issue to fix). todo: not started. skipped: not needed for this item (fiction skips research).
 */
export type StepState = 'done' | 'working' | 'blocked' | 'todo' | 'skipped';

export interface ProgressStep {
  key: StepKey;
  label: string;
  state: StepState;
  detail: string;
}

export interface Progress {
  steps: ProgressStep[];
  /** The first step that is not done or skipped; null when everything is done. */
  current: StepKey | null;
}

const ACTIVE = new Set(['QUEUED', 'RUNNING']);
const PUBLISH_ACTIVE = new Set(['SCHEDULED', 'QUEUED', 'UPLOADING', 'PROCESSING']);

/**
 * Where one content item stands, from research to publishing, for the item page's stepper. Read-only;
 * it uses the same verification gate the API enforces, so the two never disagree.
 */
@Injectable()
export class ProgressService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly items: ContentItemsService,
    private readonly gate: VerificationGateService,
  ) {}

  async get(ownerId: string, itemId: string): Promise<Progress> {
    const item = await this.items.get(ownerId, itemId);
    const steps: ProgressStep[] = [];
    const add = (key: StepKey, label: string, state: StepState, detail: string) =>
      steps.push({ key, label, state, detail });

    // Research and verification.
    const gate = await this.gate.check(ownerId, item.id);
    if (gate.path === 'FICTIONAL') {
      add('research', 'Research', 'skipped', 'Not needed for fiction');
      add('verify', 'Verify', 'skipped', 'Not needed for fiction');
    } else if (gate.path === 'UNCHECKED') {
      add('research', 'Research', 'skipped', 'Fact check is off for this video');
      add('verify', 'Verify', 'skipped', 'Fact check is off for this video');
    } else {
      const report = await this.prisma.researchReport.findFirst({
        where: { ownerId, contentItemId: item.id },
        orderBy: { createdAt: 'desc' },
      });
      if (gate.reportId) add('research', 'Research', 'done', 'Sources gathered');
      else if (report && ACTIVE.has(report.status))
        add('research', 'Research', 'working', 'Gathering sources…');
      else if (report?.status === 'FAILED')
        add('research', 'Research', 'blocked', 'Research failed; start it again');
      else add('research', 'Research', 'todo', 'Start research');

      if (gate.allowed) add('verify', 'Verify', 'done', 'All claims verified');
      else if (!gate.reportId) add('verify', 'Verify', 'todo', 'After research');
      else
        add(
          'verify',
          'Verify',
          'blocked',
          gate.issues[0]?.message ?? 'Claims need evidence or your review',
        );
    }

    // Script (primary language: the first script created).
    const script = await this.prisma.script.findFirst({
      where: { ownerId, contentItemId: item.id },
      orderBy: { createdAt: 'asc' },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const version = script?.versions[0] ?? null;
    const scriptJob = await this.prisma.generationJob.findFirst({
      where: { ownerId, entityType: SCRIPT_ENTITY, entityId: item.id },
      orderBy: { createdAt: 'desc' },
    });
    if (scriptJob && ACTIVE.has(scriptJob.status))
      add('script', 'Script', 'working', 'Writing the script…');
    else if (!version)
      add(
        'script',
        'Script',
        scriptJob?.status === 'FAILED' ? 'blocked' : 'todo',
        scriptJob?.status === 'FAILED' ? 'Writing failed; try again' : 'Generate a script',
      );
    else if (!version.traceable)
      add('script', 'Script', 'blocked', `Version ${String(version.version)} has issues to fix`);
    else add('script', 'Script', 'done', `Version ${String(version.version)}`);

    // Media, video, review and publishing follow the latest script version.
    const mediaJob = version
      ? await this.prisma.generationJob.findFirst({
          where: { ownerId, entityType: MEDIA_ENTITY, entityId: version.id },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    if (!mediaJob) add('media', 'Media', 'todo', 'Voice, visuals and subtitles');
    else if (ACTIVE.has(mediaJob.status)) add('media', 'Media', 'working', 'Making media…');
    else if (mediaJob.status === 'FAILED')
      add('media', 'Media', 'blocked', 'Media failed; try again');
    else add('media', 'Media', 'done', 'Voice, visuals and subtitles ready');

    const video = version
      ? await this.prisma.video.findFirst({
          where: { ownerId, scriptVersionId: version.id },
          orderBy: { revision: 'desc' },
        })
      : null;
    if (!video) add('video', 'Video', 'todo', 'Render the video');
    else if (video.status === 'FAILED')
      add('video', 'Video', 'blocked', `Revision ${String(video.revision)} failed to render`);
    else if (video.status !== 'READY')
      add('video', 'Video', 'working', `Rendering revision ${String(video.revision)}…`);
    else add('video', 'Video', 'done', `Revision ${String(video.revision)} ready`);

    const ready = video?.status === 'READY' ? video : null;
    const approval = ready
      ? await this.prisma.approval.findFirst({
          where: { ownerId, videoId: ready.id, revokedAt: null },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    if (!ready) add('review', 'Review', 'todo', 'After the video is ready');
    else if (!approval) add('review', 'Review', 'todo', 'Watch and approve this revision');
    else if (approval.decision === 'REJECTED')
      add('review', 'Review', 'blocked', 'Changes requested');
    else add('review', 'Review', 'done', `Revision ${String(ready.revision)} approved`);

    const jobs =
      approval?.decision === 'APPROVED' && ready
        ? await this.prisma.publishJob.findMany({ where: { ownerId, videoId: ready.id } })
        : [];
    const published = jobs.filter((j) => j.status === 'PUBLISHED').length;
    if (!jobs.length)
      add(
        'publish',
        'Publish',
        'todo',
        approval?.decision === 'APPROVED' ? 'Choose where to post' : 'After approval',
      );
    else if (jobs.some((j) => PUBLISH_ACTIVE.has(j.status)))
      add('publish', 'Publish', 'working', 'Posting or scheduled…');
    else if (jobs.some((j) => j.status === 'FAILED'))
      add('publish', 'Publish', 'blocked', `${String(published)} of ${String(jobs.length)} posted`);
    else if (published) add('publish', 'Publish', 'done', `Posted to ${String(published)}`);
    else add('publish', 'Publish', 'todo', 'Posts were cancelled');

    const current = steps.find((s) => s.state !== 'done' && s.state !== 'skipped')?.key ?? null;
    return { steps, current };
  }
}
