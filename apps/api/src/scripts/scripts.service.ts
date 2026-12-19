import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type ScriptContent,
  normalizeScriptContent,
  parseScriptContent,
  totalDuration,
} from '@uvs/ai-core';
import { readBrief } from '../content-items/content-items.service.js';
import type { Prisma, PrismaClient, Script, ScriptVersion } from '@uvs/database';
import type { Language } from '@uvs/shared-types';
import {
  CONTENT_JOBS,
  briefIssues,
  type EditScriptVersion,
  type GenerateScripts,
  type ScriptJobPayload,
} from '@uvs/validation';
import {
  hasBlockingIssue,
  resolvedRulesSchema,
  referencesFromSources,
  scriptIssues,
  type TraceClaim,
} from '@uvs/verification-core';
import { AppError, conflict } from '../common/errors.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { ContentItemsService } from '../content-items/content-items.service.js';
import { ProjectRulesService } from '../context/project-rules.service.js';
import { QueueService } from '../infra/queue.service.js';
import { PRISMA } from '../infra/tokens.js';
import { toJobView } from '../jobs/jobs.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { VerificationGateService } from '../verification/verification-gate.service.js';

export const SCRIPT_ENTITY = 'content_item_script';
const ACTIVE = ['QUEUED', 'RUNNING'] as const;
/** Language the evidence (and so the claim text) is in; matches the content worker. */
const CLAIMS_LANGUAGE = 'en';

const unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);
const hashContent = (c: ScriptContent) =>
  createHash('sha256').update(JSON.stringify(c)).digest('hex');

export const toVersionSummary = (v: ScriptVersion) => ({
  id: v.id,
  scriptId: v.scriptId,
  version: v.version,
  language: v.language,
  origin: v.origin,
  parentVersionId: v.parentVersionId,
  traceable: v.traceable,
  needsReview: v.needsReview,
  durationSec: v.durationSec,
  claimIds: v.claimIds,
  verificationSnapshotId: v.verificationSnapshotId,
  provider: v.provider,
  model: v.model,
  createdAt: v.createdAt.toISOString(),
});

export const toVersionView = (v: ScriptVersion) => ({
  ...toVersionSummary(v),
  // Versions stored before a field existed read with its default, so the editor can open them.
  content: normalizeScriptContent(v.content) as ScriptContent,
  contentHash: v.contentHash,
  contextHash: v.contextHash,
  contextSnapshotId: v.contextSnapshotId,
  researchSnapshotId: v.researchSnapshotId,
  issues: v.issues,
  notes: v.notes,
});

const toScriptView = (s: Script & { versions: ScriptVersion[] }) => ({
  id: s.id,
  contentItemId: s.contentItemId,
  language: s.language,
  latestVersion: s.latestVersion,
  latest: s.versions[0] ? toVersionSummary(s.versions[0]) : null,
  updatedAt: s.updatedAt.toISOString(),
});

@Injectable()
export class ScriptsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly items: ContentItemsService,
    private readonly projects: ProjectsService,
    private readonly rules: ProjectRulesService,
    private readonly gate: VerificationGateService,
    private readonly queues: QueueService,
  ) {}

  /** 202. The server-side gate runs first: factual content needs a valid verification snapshot. */
  async generate(ownerId: string, itemId: string, input: GenerateScripts, requestId?: string) {
    const item = await this.items.get(ownerId, itemId);
    const project = await this.projects.getActive(ownerId, item.projectId);
    if (item.status === 'ARCHIVED')
      throw conflict('ITEM_ARCHIVED', 'This content item is archived');
    // Default: the item's first language the project has enabled (a Nepali request is written in
    // Nepali), else the project's default.
    const languages = (input.languages ?? [
      item.languages.find((l) => project.languages.includes(l)) ?? project.defaultLanguage,
    ]) as Language[];
    const unsupported = languages.filter((l) => !project.languages.includes(l));
    if (unsupported.length)
      throw unprocessable(
        'LANGUAGE_NOT_ENABLED',
        `Enable ${unsupported.join(', ')} in the project settings first`,
      );
    const busy = await this.prisma.generationJob.count({
      where: { ownerId, entityType: SCRIPT_ENTITY, entityId: item.id, status: { in: [...ACTIVE] } },
    });
    if (busy) throw conflict('SCRIPT_IN_PROGRESS', 'A script is already being generated');
    // What the video mode needs must be in the brief before any model is called (Phase 15).
    const missing = briefIssues(item.mode, readBrief(item.brief));
    if (missing[0]) throw unprocessable('BRIEF_INCOMPLETE', missing[0].message);

    const gate = await this.gate.assertAllowed(ownerId, item.id);
    const ctx = await this.rules.snapshot(ownerId, item.projectId, {
      purpose: 'script',
      contentItemId: item.id,
    });
    const correlationId = requestId ?? randomUUID();
    const job = await this.prisma.$transaction(async (tx) => {
      // Lock the item row first, then check again: two "Generate" clicks at once must not start
      // two scripts (two AI calls, two versions). The second request waits here for the first to
      // commit, then sees its job and is refused.
      await tx.contentItem.update({ where: { id: item.id }, data: { status: 'SCRIPTING' } });
      const running = await tx.generationJob.count({
        where: {
          ownerId,
          entityType: SCRIPT_ENTITY,
          entityId: item.id,
          status: { in: [...ACTIVE] },
        },
      });
      if (running) throw conflict('SCRIPT_IN_PROGRESS', 'A script is already being generated');
      const j = await tx.generationJob.create({
        data: {
          ownerId,
          type: CONTENT_JOBS.script,
          entityType: SCRIPT_ENTITY,
          entityId: item.id,
          correlationId,
        },
      });
      return j;
    });
    const payload: ScriptJobPayload = {
      schemaVersion: 1,
      correlationId,
      ownerId,
      entityId: item.id,
      generationJobId: job.id,
      data: {
        contentItemId: item.id,
        contextSnapshotId: ctx.id,
        languages,
        verificationSnapshotId: gate.path === 'FACTUAL' ? gate.verificationSnapshotId : null,
        instructions: input.instructions,
      },
    };
    try {
      await this.queues.enqueue('content', CONTENT_JOBS.script, payload);
    } catch (err) {
      await this.prisma.$transaction([
        this.prisma.generationJob.update({
          where: { id: job.id },
          data: { status: 'FAILED', error: 'Could not queue the script', finishedAt: new Date() },
        }),
        this.prisma.contentItem.updateMany({
          where: { id: item.id, status: 'SCRIPTING' },
          data: { status: 'DRAFT' },
        }),
      ]);
      throw err;
    }
    return { job: toJobView(job), languages, path: gate.path };
  }

  async list(ownerId: string, itemId: string) {
    const item = await this.items.get(ownerId, itemId);
    const [scripts, job] = await Promise.all([
      this.prisma.script.findMany({
        where: { ownerId, contentItemId: item.id },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.generationJob.findFirst({
        where: { ownerId, entityType: SCRIPT_ENTITY, entityId: item.id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { scripts: scripts.map(toScriptView), job: job ? toJobView(job) : null };
  }

  async versions(ownerId: string, scriptId: string) {
    const s = assertFound(
      await this.prisma.script.findFirst({ where: ownedById(scriptId, ownerId) }),
      'Script',
    );
    const rows = await this.prisma.scriptVersion.findMany({
      where: { ownerId, scriptId: s.id },
      orderBy: { version: 'desc' },
    });
    return rows.map(toVersionSummary);
  }

  private async getVersionRow(ownerId: string, id: string) {
    return assertFound(
      await this.prisma.scriptVersion.findFirst({
        where: ownedById(id, ownerId),
        include: { script: true },
      }),
      'Script version',
    );
  }

  async getVersion(ownerId: string, id: string) {
    return toVersionView(await this.getVersionRow(ownerId, id));
  }

  /**
   * Edits never change a version: they store a new one (P07-BE-06), re-checked for factual
   * traceability against the same frozen verification snapshot (P07-QA-01) and for safety.
   */
  async edit(ownerId: string, id: string, input: EditScriptVersion, userId: string) {
    const parent = await this.getVersionRow(ownerId, id);
    const parsed = parseScriptContent(input.content);
    if (!parsed.success)
      throw unprocessable('INVALID_SCRIPT', 'The script does not match the expected structure', {
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    const content: ScriptContent = { ...parsed.data, language: parent.language as 'en' | 'ne' };
    const contentHash = hashContent(content);
    if (contentHash === parent.contentHash) throw conflict('NO_CHANGE', 'Nothing changed');

    const [vs, ctx] = await Promise.all([
      parent.verificationSnapshotId
        ? this.prisma.verificationSnapshot.findFirst({
            where: { id: parent.verificationSnapshotId, ownerId },
          })
        : null,
      parent.contextSnapshotId
        ? this.prisma.contextSnapshot.findFirst({
            where: { id: parent.contextSnapshotId, ownerId },
          })
        : null,
    ]);
    const rules = resolvedRulesSchema.safeParse(
      (ctx?.context as { rules?: unknown } | null)?.rules,
    );
    // Edits are checked for copied source text too (originality, PRD §19).
    // Without a verification snapshot (fact-checking off), the item's latest finished research is used.
    const reportId =
      vs?.reportId ??
      (
        await this.prisma.researchReport.findFirst({
          where: {
            ownerId,
            status: 'COMPLETED',
            contentItem: { scripts: { some: { id: parent.scriptId } } },
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        })
      )?.id;
    const sources = reportId
      ? await this.prisma.source.findMany({
          where: { ownerId, reportId },
          select: { title: true, site: true, excerpts: true },
        })
      : [];
    const issues = scriptIssues(content, {
      // The originality rule is on by default and can only be made stricter, never switched off by a project.
      references:
        rules.success && !rules.data.safety.requireOriginality
          ? []
          : referencesFromSources(sources),
      claims: (vs?.claims ?? []) as unknown as TraceClaim[],
      compareWording: content.language === CLAIMS_LANGUAGE,
      factualPath: !!parent.verificationSnapshotId,
      // Written with fact-checking off: facts are not traced to claims (safety and originality still are).
      ...((parent.context as { factCheck?: boolean } | null)?.factCheck === false
        ? { factCheck: false }
        : {}),
      rules: rules.success
        ? {
            disallowedTopics: rules.data.safety.disallowedTopics,
            bannedPhrases: rules.data.style.bannedPhrases,
          }
        : { disallowedTopics: [], bannedPhrases: [] },
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const script = await tx.script.update({
        where: { id: parent.scriptId },
        data: { latestVersion: { increment: 1 } },
      });
      return tx.scriptVersion.create({
        data: {
          ownerId,
          scriptId: script.id,
          version: script.latestVersion,
          language: parent.language,
          origin: 'EDITED',
          parentVersionId: parent.id,
          content: content,
          contentHash,
          contextHash: parent.contextHash,
          contextSnapshotId: parent.contextSnapshotId,
          researchSnapshotId: parent.researchSnapshotId,
          verificationSnapshotId: parent.verificationSnapshotId,
          claimIds: [...new Set(content.scenes.flatMap((s) => s.claimIds))],
          issues: issues as unknown as Prisma.InputJsonArray,
          traceable: !hasBlockingIssue(issues),
          needsReview:
            hasBlockingIssue(issues) || (parent.needsReview && parent.origin === 'TRANSLATED'),
          notes: parent.origin === 'TRANSLATED' ? parent.notes : [],
          durationSec: totalDuration(content),
          provider: null,
          model: null,
          createdById: userId,
        },
      });
    });
    return toVersionView(created);
  }
}
