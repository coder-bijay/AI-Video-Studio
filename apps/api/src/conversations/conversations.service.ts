import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type ContentIntent, contentIntentSchema } from '@uvs/ai-core';
import type { Conversation, GenerationJob, Message, PrismaClient } from '@uvs/database';
import type { Paginated } from '@uvs/shared-types';
import {
  CONTENT_JOBS,
  type createConversationSchema,
  type PaginationQuery,
  PROMPT_MAX,
  type SendMessage,
  sendMessageSchema,
  type UnderstandJobPayload,
  type z,
} from '@uvs/validation';
import { conflict } from '../common/errors.js';
import { briefFromRequest } from '../content-items/brief-from-request.js';
import { assertFound, ownedById } from '../common/owner-scope.js';
import { pageArgs, paginated } from '../common/pagination.js';
import { QueueService } from '../infra/queue.service.js';
import { PRISMA } from '../infra/tokens.js';
import { toJobView } from '../jobs/jobs.service.js';
import { ProjectsService } from '../projects/projects.service.js';

const DEFAULT_TITLE = 'New conversation';
const ACTIVE_JOB = ['QUEUED', 'RUNNING'] as const;

interface StoredAttachment {
  name: string;
  mimeType: string;
  size: number;
}

export const toMessageView = (m: Message, job?: GenerationJob) => ({
  id: m.id,
  role: m.role,
  content: m.content,
  // Attachment text is not echoed back: it is untrusted input kept only for analysis.
  attachments: (m.attachments as unknown as (StoredAttachment & { text?: string })[]).map(
    ({ name, mimeType, size }) => ({ name, mimeType, size }),
  ),
  preferences: m.preferences as { language?: string; durationSec?: number },
  intent: (m.intent ?? null) as ContentIntent | null,
  replyToId: m.replyToId,
  job: job ? toJobView(job) : null,
  createdAt: m.createdAt.toISOString(),
});

export const toConversationView = (c: Conversation & { _count?: { messages: number } }) => ({
  id: c.id,
  projectId: c.projectId,
  contentItemId: c.contentItemId,
  title: c.title,
  messageCount: c._count?.messages ?? 0,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

@Injectable()
export class ConversationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly projects: ProjectsService,
    private readonly queues: QueueService,
  ) {}

  async list(ownerId: string, projectId: string, q: PaginationQuery) {
    const p = await this.projects.get(ownerId, projectId);
    const where = { ownerId, projectId: p.id };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.conversation.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        include: { _count: { select: { messages: true } } },
        ...pageArgs(q),
      }),
      this.prisma.conversation.count({ where }),
    ]);
    return paginated(items.map(toConversationView), total, q) satisfies Paginated<unknown>;
  }

  async create(
    ownerId: string,
    projectId: string,
    input: z.output<typeof createConversationSchema>,
  ) {
    const p = await this.projects.getActive(ownerId, projectId);
    if (input.contentItemId) {
      assertFound(
        await this.prisma.contentItem.findFirst({
          where: { ...ownedById(input.contentItemId, ownerId), projectId: p.id },
        }),
        'Content item',
      );
    }
    return this.prisma.conversation.create({
      data: {
        ownerId,
        projectId: p.id,
        contentItemId: input.contentItemId ?? null,
        title: input.title || DEFAULT_TITLE,
      },
    });
  }

  async getOwned(ownerId: string, id: string): Promise<Conversation> {
    return assertFound(
      await this.prisma.conversation.findFirst({ where: ownedById(id, ownerId) }),
      'Conversation',
    );
  }

  async get(ownerId: string, id: string) {
    const c = await this.getOwned(ownerId, id);
    const messages = await this.prisma.message.findMany({
      where: { conversationId: c.id, ownerId },
      orderBy: { createdAt: 'asc' },
    });
    const jobs = await this.prisma.generationJob.findMany({
      where: {
        ownerId,
        entityType: 'message',
        entityId: { in: messages.filter((m) => m.role === 'USER').map((m) => m.id) },
      },
      orderBy: { createdAt: 'asc' },
    });
    // Latest job per user message wins (retries create new jobs).
    const jobByMessage = new Map(jobs.map((j) => [j.entityId, j]));
    // Items already created from replies, so the reply card links to them after a reload.
    const made = await this.prisma.contentItem.findMany({
      where: { ownerId, sourceMessageId: { in: messages.map((m) => m.id) } },
      select: { id: true, sourceMessageId: true },
    });
    const itemByMessage = new Map(made.map((i) => [i.sourceMessageId, i.id]));
    return {
      ...toConversationView({ ...c, _count: { messages: messages.length } }),
      messages: messages.map((m) => ({
        ...toMessageView(m, jobByMessage.get(m.id)),
        contentItemId: itemByMessage.get(m.id) ?? null,
      })),
    };
  }

  private async assertIdle(ownerId: string, conversationId: string) {
    const userMessageIds = (
      await this.prisma.message.findMany({
        where: { conversationId, ownerId, role: 'USER' },
        select: { id: true },
      })
    ).map((m) => m.id);
    const busy = await this.prisma.generationJob.count({
      where: {
        ownerId,
        entityType: 'message',
        entityId: { in: userMessageIds },
        status: { in: [...ACTIVE_JOB] },
      },
    });
    if (busy)
      throw conflict(
        'ANALYSIS_IN_PROGRESS',
        'Wait for the current reply before sending another message',
      );
  }

  private async startJob(
    ownerId: string,
    conversationId: string,
    messageId: string,
    correlationId: string,
  ) {
    const job = await this.prisma.generationJob.create({
      data: {
        ownerId,
        type: CONTENT_JOBS.understand,
        entityType: 'message',
        entityId: messageId,
        correlationId,
      },
    });
    const payload: UnderstandJobPayload = {
      schemaVersion: 1,
      correlationId,
      ownerId,
      entityId: messageId,
      generationJobId: job.id,
      data: { conversationId, messageId },
    };
    try {
      await this.queues.enqueue('content', CONTENT_JOBS.understand, payload);
    } catch (err) {
      await this.prisma.generationJob.update({
        where: { id: job.id },
        data: { status: 'FAILED', error: 'Could not queue the analysis', finishedAt: new Date() },
      });
      throw err;
    }
    return job;
  }

  /** Stores the message and queues analysis; the reply arrives asynchronously (202). */
  async send(ownerId: string, id: string, input: SendMessage, requestId?: string) {
    const c = await this.getOwned(ownerId, id);
    await this.projects.getActive(ownerId, c.projectId);
    await this.assertIdle(ownerId, c.id);
    const attachments = input.attachments.map((a) => ({ ...a, size: a.text.length }));
    const preferences = {
      ...(input.language ? { language: input.language } : {}),
      ...(input.durationSec ? { durationSec: input.durationSec } : {}),
    };
    const message = await this.prisma.$transaction(async (tx) => {
      const m = await tx.message.create({
        data: {
          ownerId,
          conversationId: c.id,
          role: 'USER',
          content: input.content,
          attachments: attachments,
          preferences,
        },
      });
      await tx.conversation.update({
        where: { id: c.id },
        data:
          c.title === DEFAULT_TITLE
            ? { title: input.content.slice(0, 80) }
            : { updatedAt: new Date() },
      });
      return m;
    });
    const job = await this.startJob(ownerId, c.id, message.id, requestId ?? randomUUID());
    return { message: toMessageView(message, job), job: toJobView(job) };
  }

  /**
   * Classify an item made from a form (not from chat): its title and prompt go through the same
   * understanding job as a chat message, in a conversation linked to the item, and the worker then
   * sets the item's content type, risk and topic. Nobody sets the content type by hand, so fiction
   * cannot be declared to skip verification.
   */
  async classify(ownerId: string, itemId: string, requestId?: string) {
    const item = assertFound(
      await this.prisma.contentItem.findFirst({ where: ownedById(itemId, ownerId) }),
      'Content item',
    );
    if (item.status === 'ARCHIVED')
      throw conflict('ITEM_ARCHIVED', 'This content item is archived');
    const content = [item.title, item.prompt]
      .filter((t) => t.trim())
      .join('\n\n')
      .slice(0, PROMPT_MAX);
    const existing = await this.prisma.conversation.findFirst({
      where: { ownerId, contentItemId: item.id },
      orderBy: { createdAt: 'asc' },
    });
    const conversation =
      existing ??
      (await this.create(ownerId, item.projectId, {
        title: item.title.slice(0, 80),
        contentItemId: item.id,
      }));
    // No language preference: the request's own language is detected, and the worker makes it the
    // item's first language (a Nepali idea gets a Nepali script).
    const sent = await this.send(
      ownerId,
      conversation.id,
      sendMessageSchema.parse({ content }),
      requestId,
    );
    return { conversationId: conversation.id, ...sent };
  }

  async retry(ownerId: string, conversationId: string, messageId: string, requestId?: string) {
    const c = await this.getOwned(ownerId, conversationId);
    await this.projects.getActive(ownerId, c.projectId);
    const m = assertFound(
      await this.prisma.message.findFirst({
        where: { ...ownedById(messageId, ownerId), conversationId: c.id, role: 'USER' },
        include: { reply: true },
      }),
      'Message',
    );
    if (m.reply) throw conflict('ALREADY_ANSWERED', 'This message already has a reply');
    await this.assertIdle(ownerId, c.id);
    const job = await this.startJob(ownerId, c.id, m.id, requestId ?? randomUUID());
    return toJobView(job);
  }

  /** Turn a confirmed intent into a content item in the same project. */
  async createContentItem(ownerId: string, conversationId: string, messageId: string) {
    const c = await this.getOwned(ownerId, conversationId);
    const project = await this.projects.getActive(ownerId, c.projectId);
    const m = assertFound(
      await this.prisma.message.findFirst({
        where: { ...ownedById(messageId, ownerId), conversationId: c.id, role: 'ASSISTANT' },
        include: { replyTo: true },
      }),
      'Message',
    );
    const parsed = contentIntentSchema.safeParse(m.intent);
    if (!parsed.success) throw conflict('NO_INTENT', 'This message has no content request');
    const intent = parsed.data;
    if (intent.needsClarification) {
      throw conflict('NEEDS_CLARIFICATION', 'Answer the clarifying questions first');
    }
    // One item per reply: a second press (another tab, or after a reload) returns the first item.
    const existing = await this.prisma.contentItem.findFirst({
      where: { ownerId, sourceMessageId: m.id },
    });
    if (existing) return existing;
    const languages = project.languages.includes(intent.language)
      ? [intent.language]
      : [project.defaultLanguage];
    const create = () =>
      this.prisma.$transaction(async (tx) => {
        const item = await tx.contentItem.create({
          data: {
            ownerId,
            projectId: project.id,
            sourceMessageId: m.id,
            title: intent.title || intent.topic,
            prompt: m.replyTo?.content ?? intent.summary,
            topic: intent.topic,
            contentType: intent.contentType,
            category: intent.category,
            riskLevel: intent.riskLevel,
            languages,
            ...briefFromRequest(m.replyTo?.content ?? intent.summary, intent),
          },
        });
        if (!c.contentItemId) {
          await tx.conversation.update({ where: { id: c.id }, data: { contentItemId: item.id } });
        }
        await tx.project.update({ where: { id: project.id }, data: { updatedAt: new Date() } });
        return item;
      });
    try {
      return await create();
    } catch (err) {
      // Two presses at once: the unique reply id lets one through; the other gets that item.
      if ((err as { code?: string }).code !== 'P2002') throw err;
      const first = await this.prisma.contentItem.findFirst({
        where: { ownerId, sourceMessageId: m.id },
      });
      if (!first) throw err;
      return first;
    }
  }
}
