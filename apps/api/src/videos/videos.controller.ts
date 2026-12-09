import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { idSchema, type RenderVideo, renderVideoSchema } from '@uvs/validation';
import type { Request, Response } from 'express';
import { sendText } from '../common/download.js';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { VideosService } from './videos.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class VideosController {
  constructor(private readonly svc: VideosService) {}

  @Get('video-render-options')
  options() {
    return this.svc.options();
  }

  /** 202. Every request creates a new revision; earlier renders are never changed. */
  @Post('script-versions/:id/videos')
  @HttpCode(202)
  render(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(renderVideoSchema)) dto: RenderVideo,
    @Req() req: Request,
  ) {
    return this.svc.render(auth.userId, id, dto, req.requestId);
  }

  @Get('content-items/:id/videos')
  list(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.list(auth.userId, id);
  }

  /** Subtitles of a rendered video as an .srt download. */
  @Get('videos/:id/subtitles.srt')
  async srt(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { body, filename } = await this.svc.srt(auth.userId, id);
    return sendText(res, body, filename, 'application/x-subrip');
  }

  @Get('videos/:id')
  get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.get(auth.userId, id);
  }
}
