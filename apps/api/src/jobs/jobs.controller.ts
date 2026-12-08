import { Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { idSchema, type PaginationQuery, paginationQuerySchema } from '@uvs/validation';
import type { Request, Response } from 'express';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { JobsService, toJobView } from './jobs.service.js';

const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED']);
const SSE_POLL_MS = 1000;
/** Clients reconnect after this; keeps idle connections bounded. */
const SSE_MAX_MS = 5 * 60_000;

@Controller('jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get()
  list(
    @CurrentUser() auth: AuthContext,
    @Query(new ZodPipe(paginationQuerySchema)) q: PaginationQuery,
  ) {
    return this.jobs.list(auth.userId, q);
  }

  @Get(':id')
  async get(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return toJobView(await this.jobs.get(auth.userId, id));
  }

  /**
   * Server-sent events with the job's progress until it finishes (PRD: progress over SSE).
   * Polls the database so it works whichever worker instance runs the job.
   */
  @Get(':id/events')
  async events(
    @CurrentUser() auth: AuthContext,
    @Param('id', new ZodPipe(idSchema)) id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const first = await this.jobs.get(auth.userId, id); // 404 before the stream opens
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    let last = '';
    let closed = false;
    // Holder so `finish` can stop the poller even on the early-return path.
    const poll: { timer?: NodeJS.Timeout } = {};
    const started = Date.now();
    const send = (job: typeof first) => {
      const view = toJobView(job);
      const data = JSON.stringify(view);
      if (data !== last) {
        last = data;
        res.write(`event: job\ndata: ${data}\n\n`);
      }
      return TERMINAL.has(view.status);
    };
    const finish = () => {
      if (closed) return;
      closed = true;
      clearInterval(poll.timer);
      res.end();
    };
    req.on('close', finish);
    // On a terminal event the client closes the stream; end it ourselves shortly after if it does not.
    const endSoon = () => setTimeout(finish, 1500);
    if (send(first)) {
      endSoon();
      return;
    }
    let ticks = 0;
    poll.timer = setInterval(() => {
      ticks += 1;
      void this.jobs
        .get(auth.userId, id)
        .then((job) => {
          if (closed) return;
          if (send(job)) {
            clearInterval(poll.timer);
            endSoon();
          } else if (Date.now() - started > SSE_MAX_MS) finish();
          else if (ticks % 15 === 0) res.write(': keep-alive\n\n');
        })
        .catch(finish);
    }, SSE_POLL_MS);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@CurrentUser() auth: AuthContext, @Param('id', new ZodPipe(idSchema)) id: string) {
    return toJobView(await this.jobs.cancel(auth.userId, id));
  }
}
