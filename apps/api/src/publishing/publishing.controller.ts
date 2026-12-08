import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import {
  idSchema,
  type ListPublishJobsQuery,
  listPublishJobsQuerySchema,
  type PublishNow,
  publishNowSchema,
  type SchedulePublish,
  schedulePublishSchema,
} from '@uvs/validation';
import type { Request } from 'express';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { PublishingService } from './publishing.service.js';

@Controller()
export class PublishingController {
  constructor(private readonly svc: PublishingService) {}

  @Get('videos/:id/publish-defaults')
  defaults(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.svc.defaults(auth.userId, id);
  }

  /** Same checks as publishing, without creating anything: powers the confirmation summary. */
  @Post('videos/:id/publish/preview')
  @HttpCode(200)
  preview(
    @CurrentUser() auth: AuthContext,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Body() body: unknown,
  ) {
    const dto =
      body && typeof body === 'object' && 'schedule' in body
        ? new ZodPipe(schedulePublishSchema).transform(body)
        : new ZodPipe(publishNowSchema).transform(body);
    return this.svc.preview(auth.userId, id, dto as PublishNow | SchedulePublish);
  }

  @Post('videos/:id/publish')
  @HttpCode(202)
  publish(
    @CurrentUser() auth: AuthContext,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Body(new ZodPipe(publishNowSchema)) dto: PublishNow,
    @Req() req: Request,
  ) {
    return this.svc.publish(auth.userId, id, dto, req.requestId);
  }

  @Post('videos/:id/schedule')
  @HttpCode(202)
  schedule(
    @CurrentUser() auth: AuthContext,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Body(new ZodPipe(schedulePublishSchema)) dto: SchedulePublish,
    @Req() req: Request,
  ) {
    return this.svc.publish(auth.userId, id, dto, req.requestId);
  }

  @Get('publish-jobs')
  list(
    @CurrentUser() auth: AuthContext,
    @Query(new ZodPipe(listPublishJobsQuerySchema)) q: ListPublishJobsQuery,
  ) {
    return this.svc.list(auth.userId, q);
  }

  @Get('publish-jobs/:id')
  get(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.svc.get(auth.userId, id);
  }

  @Post('publish-jobs/:id/retry')
  @HttpCode(202)
  retry(
    @CurrentUser() auth: AuthContext,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Req() req: Request,
  ) {
    return this.svc.retry(auth.userId, id, req.requestId);
  }

  @Post('publish-jobs/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return this.svc.cancel(auth.userId, id);
  }
}
