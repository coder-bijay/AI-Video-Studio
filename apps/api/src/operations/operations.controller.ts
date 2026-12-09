import { Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { QueueName } from '@uvs/queue';
import {
  type DaysQuery,
  daysQuerySchema,
  deadLetterIdSchema,
  queueKeySchema,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { OperationsService } from './operations.service.js';

@Controller()
export class OperationsController {
  constructor(private readonly ops: OperationsService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() auth: AuthContext) {
    return this.ops.dashboard(auth.userId);
  }

  @Get('notifications')
  notifications(@CurrentUser() auth: AuthContext) {
    return this.ops.notifications(auth.userId);
  }

  @Post('notifications/read')
  @HttpCode(200)
  read(@CurrentUser() auth: AuthContext) {
    return this.ops.markNotificationsRead(auth.userId);
  }

  @Get('usage')
  usage(@CurrentUser() auth: AuthContext, @Query(new ZodPipe(daysQuerySchema)) q: DaysQuery) {
    return this.ops.usage(auth.userId, q.days);
  }

  @Get('ops/metrics')
  metrics(@CurrentUser() auth: AuthContext, @Query(new ZodPipe(daysQuerySchema)) q: DaysQuery) {
    return this.ops.metrics(auth.userId, q.days);
  }

  @Get('ops/dead-letters')
  deadLetters(@CurrentUser() auth: AuthContext) {
    return this.ops.deadLetters(auth.userId);
  }

  @Post('ops/dead-letters/:queue/:id/retry')
  @HttpCode(202)
  retry(
    @CurrentUser() auth: AuthContext,
    @Param('queue', new ZodPipe(queueKeySchema)) queue: QueueName,
    @Param('id', new ZodPipe(deadLetterIdSchema)) id: string,
  ) {
    return this.ops.retryDeadLetter(auth.userId, queue, id);
  }

  @Delete('ops/dead-letters/:queue/:id')
  @HttpCode(204)
  async discard(
    @CurrentUser() auth: AuthContext,
    @Param('queue', new ZodPipe(queueKeySchema)) queue: QueueName,
    @Param('id', new ZodPipe(deadLetterIdSchema)) id: string,
  ) {
    await this.ops.discardDeadLetter(auth.userId, queue, id);
  }
}
