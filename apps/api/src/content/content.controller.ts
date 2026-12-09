import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  CreateContentItemSchema as CreateItem,
  MessageSchema as MessageBody,
  PageQuery,
  PatchContentItemSchema as PatchItem,
  StartAutopilotSchema,
} from '@avs/validation';
import { audit } from '../common/audit';
import { autoActivity } from './auto-activity';
import { page } from '../common/pagination';
import { CurrentUser, Db, JobsService, ZodPipe, type AuthUser } from '../common/common';
import { ownedContentItem, ownedProject } from '../common/ownership';

@Controller()
export class ContentController {
  constructor(
    private readonly db: Db,
    private readonly jobs: JobsService,
  ) {}

  @Get('projects/:id/content-items')
  async list(@CurrentUser() u: AuthUser, @Param('id') projectId: string, @Query(new ZodPipe(PageQuery)) q: PageQuery) {
    await ownedProject(this.db.client, u.id, projectId);
    const rows = await this.db.client.contentItem.findMany({
      where: { projectId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.take + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    });
    return page(rows, q.take);
  }

  /** Creates the item, opens a conversation with the prompt, and queues classification. */
  @Post('projects/:id/content-items')
  @HttpCode(202)
  async create(@CurrentUser() u: AuthUser, @Param('id') projectId: string, @Body(new ZodPipe(CreateItem)) body: z.infer<typeof CreateItem>) {
    const project = await ownedProject(this.db.client, u.id, projectId);
    // Attachments must be the owner's own confirmed media; anything else is a 404 like a missing asset.
    const attach = [...new Set(body.attachmentAssetIds)];
    if (attach.length && (await this.db.client.asset.count({ where: { id: { in: attach }, ownerId: u.id, confirmed: true } })) !== attach.length) {
      throw new NotFoundException('Attached media not found');
    }
    // An own music track must be the owner's own confirmed audio.
    if (
      body.music &&
      'assetId' in body.music &&
      !(await this.db.client.asset.count({ where: { id: body.music.assetId, ownerId: u.id, confirmed: true, type: 'AUDIO' } }))
    ) {
      throw new NotFoundException('Music track not found');
    }
    const item = await this.db.client.contentItem.create({
      data: {
        projectId,
        prompt: body.prompt,
        languages: body.languages ?? project.languages,
        targetDurationSec: body.targetDurationSec ?? null,
        mode: body.mode,
        autoPost: body.mode === 'AUTO' && body.autoPost,
        // Auto mode: the owner attested to the safety review when choosing it.
        safetyChecked: body.mode === 'AUTO' && body.safetyConfirmed,
        factCheck: body.factCheck,
        ownScript: body.ownScript,
        factScope: body.factScope,
        extraFormats: body.extraFormats,
        ...(body.music ? { music: body.music } : {}),
        // Photos and clips become scene visuals when the video is generated (other files stay chat context).
        mediaAssetIds: await this.visualMedia(u.id, attach),
        conversations: {
          create: {
            projectId,
            title: body.prompt.slice(0, 80),
            messages: {
              create: {
                role: 'USER',
                content: body.prompt,
                attachments: { assetIds: attach, targetDurationSec: body.targetDurationSec ?? null },
              },
            },
          },
        },
      },
    });
    if (item.mode === 'AUTO')
      await audit(this.db.client, u.id, 'ContentItem', item.id, 'auto_mode_started', { autoPost: item.autoPost, safetyConfirmed: true });
    const job = await this.jobs.start(u.id, 'CLASSIFY', 'classify', { type: 'ContentItem', id: item.id }, {});
    return { item, ...job };
  }

  /**
   * Turns auto mode on, or resumes it after it stopped (once the owner fixed what it asked for).
   * It picks up from wherever the idea is now; nothing already done is redone.
   */
  @Post('content-items/:id/autopilot')
  @HttpCode(202)
  async startAutopilot(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(StartAutopilotSchema)) b: z.infer<typeof StartAutopilotSchema>) {
    const item = await ownedContentItem(this.db.client, u.id, id);
    if (['APPROVED', 'PUBLISHED'].includes(item.status))
      throw new ConflictException('This video is already approved; there is nothing left for auto mode to do');
    await this.db.client.contentItem.update({
      where: { id },
      data: { mode: 'AUTO', autoStage: null, autoError: null, safetyChecked: true, ...(b.autoPost === undefined ? {} : { autoPost: b.autoPost }) },
    });
    await audit(this.db.client, u.id, 'ContentItem', id, 'auto_mode_started', { autoPost: b.autoPost, safetyConfirmed: true, from: item.status });
    return this.jobs.start(u.id, 'AUTOPILOT', 'autopilot', { type: 'ContentItem', id }, {});
  }

  /** Back to manual: steps already running finish, but nothing new starts by itself. */
  @Delete('content-items/:id/autopilot')
  async stopAutopilot(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedContentItem(this.db.client, u.id, id);
    await audit(this.db.client, u.id, 'ContentItem', id, 'auto_mode_stopped');
    return this.db.client.contentItem.update({ where: { id }, data: { mode: 'MANUAL', autoStage: null, autoError: null }, select: { id: true, mode: true } });
  }

  @Get('content-items/:id')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await ownedContentItem(this.db.client, u.id, id);
    const item = await this.db.client.contentItem.findUnique({
      where: { id },
      include: {
        project: { include: { audienceProfile: true } },
        conversations: { include: { messages: { orderBy: { createdAt: 'asc' } } } },
        researchReports: { orderBy: { createdAt: 'desc' }, take: 1, include: { _count: { select: { claims: true } } } },
        motorcycle: { include: { specifications: true } },
        scripts: { include: { versions: { orderBy: { version: 'desc' } } } },
      },
    });
    // Auto mode's banner: the step running now and how long nothing has changed.
    return item && item.mode === 'AUTO' ? { ...item, autoActivity: await autoActivity(this.db.client, item) } : item;
  }

  @Patch('content-items/:id')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(PatchItem)) body: z.infer<typeof PatchItem>) {
    await ownedContentItem(this.db.client, u.id, id);
    if (body.mediaAssetIds) {
      const wanted = [...new Set(body.mediaAssetIds)];
      // Owner's own, usable photos/videos only; anything else is a 404 like a missing asset.
      if ((await this.visualMedia(u.id, wanted)).length !== wanted.length) throw new NotFoundException('Photo or video not found');
      body = { ...body, mediaAssetIds: wanted };
    }
    return this.db.client.contentItem.update({ where: { id }, data: body });
  }

  /** The ids (in the given order) that are this owner's confirmed photos or videos. */
  private async visualMedia(ownerId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const ok = await this.db.client.asset.findMany({
      where: { id: { in: ids }, ownerId, confirmed: true, type: { in: ['IMAGE', 'VIDEO'] } },
      select: { id: true },
    });
    const set = new Set(ok.map((a) => a.id));
    return ids.filter((i) => set.has(i));
  }

  @Post('content-items/:id/conversations')
  async createConversation(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const item = await ownedContentItem(this.db.client, u.id, id);
    return this.db.client.conversation.create({ data: { projectId: item.projectId, contentItemId: id } });
  }

  @Post('conversations/:id/messages')
  async addMessage(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body(new ZodPipe(MessageBody)) body: z.infer<typeof MessageBody>) {
    const conv = await this.db.client.conversation.findFirst({ where: { id, project: { ownerId: u.id } } });
    if (!conv) throw new NotFoundException('Conversation not found');
    const msg = await this.db.client.message.create({ data: { conversationId: id, role: 'USER', content: body.content } });
    // Answering auto mode's question lets it carry on after the new classification.
    if (conv.contentItemId) {
      await this.db.client.contentItem.updateMany({
        where: { id: conv.contentItemId, mode: 'AUTO', autoStage: 'stopped' },
        data: { autoStage: null, autoError: null },
      });
    }
    // A follow-up (e.g. answering a clarification) re-runs classification on the whole conversation.
    const job = conv.contentItemId ? await this.jobs.start(u.id, 'CLASSIFY', 'classify', { type: 'ContentItem', id: conv.contentItemId }, {}) : null;
    return { message: msg, ...(job ?? {}) };
  }
}
