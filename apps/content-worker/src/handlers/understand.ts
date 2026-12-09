import {
  type LlmAdapter,
  LlmError,
  understandContent,
  type UnderstandingInput,
} from '@uvs/ai-core';
import { type PrismaClient, recordUsage } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import { InvalidPayloadError, type JobHandler, UnrecoverableError } from '@uvs/queue';
import type { Language } from '@uvs/shared-types';
import { understandJobPayloadSchema } from '@uvs/validation';

const HISTORY_LIMIT = 12;

export interface UnderstandDeps {
  prisma: PrismaClient;
  llm: LlmAdapter;
  logger: Logger;
}

const safeMessage = (err: unknown) =>
  err instanceof LlmError ? err.message : 'Content analysis failed';

/**
 * content.understand: analyse the latest user message and append the assistant reply with the
 * validated intent. Idempotent: a message that already has a reply is not analysed again.
 */
export function createUnderstandHandler({ prisma, llm, logger }: UnderstandDeps): JobHandler {
  return async (job, _token, signal) => {
    const parsed = understandJobPayloadSchema.safeParse(job.data);
    if (!parsed.success || !parsed.data.generationJobId)
      throw new InvalidPayloadError('Invalid content.understand payload');
    const { ownerId, generationJobId, data } = parsed.data;

    const gj = await prisma.generationJob.findFirst({ where: { id: generationJobId, ownerId } });
    if (!gj || gj.status === 'CANCELLED' || gj.status === 'SUCCEEDED')
      return { skipped: gj?.status ?? 'missing' };

    const message = await prisma.message.findFirst({
      where: { id: data.messageId, ownerId, conversationId: data.conversationId, role: 'USER' },
      include: {
        reply: true,
        conversation: {
          include: { project: { include: { audienceProfile: { include: { versions: true } } } } },
        },
      },
    });
    if (!message) {
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: { status: 'FAILED', error: 'The message no longer exists', finishedAt: new Date() },
      });
      throw new UnrecoverableError('message not found');
    }
    if (message.reply) {
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: { status: 'SUCCEEDED', progress: 100, finishedAt: new Date(), error: null },
      });
      return { skipped: 'already answered' };
    }

    await prisma.generationJob.update({
      where: { id: gj.id },
      data: {
        status: 'RUNNING',
        progress: 10,
        attempts: { increment: 1 },
        startedAt: gj.startedAt ?? new Date(),
      },
    });

    const history = await prisma.message.findMany({
      where: {
        conversationId: message.conversationId,
        ownerId,
        createdAt: { lte: message.createdAt },
      },
      orderBy: { createdAt: 'desc' },
      take: HISTORY_LIMIT,
    });
    const project = message.conversation.project;
    const audience = project.audienceProfile;
    const audienceVersion = audience?.versions.find((v) => v.version === audience.latestVersion);
    const prefs = message.preferences as { language?: Language; durationSec?: number };
    const input: UnderstandingInput = {
      project: {
        name: project.name,
        description: project.description,
        category: project.category,
        defaultLanguage: project.defaultLanguage as Language,
        languages: project.languages as Language[],
        audience: audience
          ? {
              name: audience.name,
              ageMin: audienceVersion?.ageMin ?? null,
              ageMax: audienceVersion?.ageMax ?? null,
            }
          : null,
      },
      conversation: history.reverse().map((m) => ({ role: m.role, content: m.content })),
      attachments: (message.attachments as { name: string; mimeType: string; text: string }[]).map(
        (a) => ({
          name: a.name,
          mimeType: a.mimeType,
          text: a.text,
        }),
      ),
      preferences: { language: prefs.language, durationSec: prefs.durationSec },
    };
    await job.updateProgress(30);

    let result: Awaited<ReturnType<typeof understandContent>>;
    try {
      result = await understandContent(llm, input, signal);
    } catch (err) {
      const retryable = !(err instanceof LlmError) || err.retryable;
      const final = !retryable || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await prisma.generationJob.update({
        where: { id: gj.id },
        data: final
          ? { status: 'FAILED', error: safeMessage(err), finishedAt: new Date() }
          : { error: `${safeMessage(err)}; retrying`, progress: 10 },
      });
      logger.warn(
        { err: safeMessage(err), retryable, final, generationJobId },
        'understanding failed',
      );
      if (!retryable) throw new UnrecoverableError(safeMessage(err));
      throw err;
    }

    // The user may have cancelled while the model was running.
    const current = await prisma.generationJob.findUnique({
      where: { id: gj.id },
      select: { status: true },
    });
    if (current?.status === 'CANCELLED') return { skipped: 'cancelled' };

    const { intent, usage, reply } = result;
    await recordUsage(
      prisma,
      {
        ownerId,
        kind: 'LLM',
        provider: usage.provider,
        model: usage.model,
        quantity: usage.inputTokens + usage.outputTokens,
        unit: 'tokens',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        contentItemId: message.conversation.contentItemId,
        generationJobId: gj.id,
      },
      (err) => {
        logger.warn({ err: safeMessage(err) }, 'usage not recorded');
      },
    );
    await prisma.$transaction(async (tx) => {
      await tx.message.create({
        data: {
          ownerId,
          conversationId: message.conversationId,
          role: 'ASSISTANT',
          content: reply,
          intent: intent,
          usage: { ...usage },
          replyToId: message.id,
        },
      });
      await tx.generationJob.update({
        where: { id: gj.id },
        data: {
          status: 'SUCCEEDED',
          progress: 100,
          error: null,
          provider: usage.provider,
          model: usage.model,
          finishedAt: new Date(),
        },
      });
      await tx.conversation.update({
        where: { id: message.conversationId },
        data: { updatedAt: new Date() },
      });
      const itemId = message.conversation.contentItemId;
      if (itemId) {
        // Classification refines the linked item; it never touches items in other projects or owners.
        const item = await tx.contentItem.findFirst({
          where: { id: itemId, ownerId, projectId: project.id },
          select: { languages: true },
        });
        // A request written in (or asking for) another language than the project's default makes
        // that language lead; the item's other languages are kept. A default guess changes nothing.
        const languages =
          item &&
          intent.language !== project.defaultLanguage &&
          project.languages.includes(intent.language)
            ? [intent.language, ...item.languages.filter((l) => l !== intent.language)].slice(0, 5)
            : undefined;
        await tx.contentItem.updateMany({
          where: { id: itemId, ownerId, projectId: project.id },
          data: intent.needsClarification
            ? { status: 'NEEDS_CLARIFICATION' }
            : {
                topic: intent.topic,
                contentType: intent.contentType,
                category: intent.category,
                riskLevel: intent.riskLevel,
                ...(languages ? { languages } : {}),
                status: 'DRAFT',
              },
        });
      }
    });
    await job.updateProgress(100);
    return { needsClarification: intent.needsClarification, riskLevel: intent.riskLevel };
  };
}
