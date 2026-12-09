import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import {
  createConversationSchema,
  idSchema,
  type PaginationQuery,
  paginationQuerySchema,
  type SendMessage,
  sendMessageSchema,
  type z,
} from '@uvs/validation';
import type { Request } from 'express';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { toContentItemView } from '../content-items/content-items.service.js';
import { ConversationsService, toConversationView } from './conversations.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class ConversationsController {
  constructor(private readonly svc: ConversationsService) {}

  @Get('projects/:id/conversations')
  list(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) projectId: string,
    @Query(new ZodPipe(paginationQuerySchema)) q: PaginationQuery,
  ) {
    return this.svc.list(auth.userId, projectId, q);
  }

  @Post('projects/:id/conversations')
  async create(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) projectId: string,
    @Body(new ZodPipe(createConversationSchema)) dto: z.output<typeof createConversationSchema>,
  ) {
    return toConversationView(await this.svc.create(auth.userId, projectId, dto));
  }

  @Get('conversations/:id')
  get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.get(auth.userId, id);
  }

  /** 202: the assistant reply is produced by the content worker; follow `job` for progress. */
  @Post('conversations/:id/messages')
  @HttpCode(202)
  send(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(sendMessageSchema)) dto: SendMessage,
    @Req() req: Request,
  ) {
    return this.svc.send(auth.userId, id, dto, req.requestId);
  }

  @Post('conversations/:id/messages/:messageId/retry')
  @HttpCode(202)
  retry(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Param('messageId', idPipe) messageId: string,
    @Req() req: Request,
  ) {
    return this.svc.retry(auth.userId, id, messageId, req.requestId);
  }

  /** 202: classify a form-made item through the understanding job (see the service). */
  @Post('content-items/:id/classify')
  @HttpCode(202)
  classify(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string, @Req() req: Request) {
    return this.svc.classify(auth.userId, id, req.requestId);
  }

  @Post('conversations/:id/messages/:messageId/content-item')
  async createContentItem(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Param('messageId', idPipe) messageId: string,
  ) {
    return toContentItemView(await this.svc.createContentItem(auth.userId, id, messageId));
  }
}
