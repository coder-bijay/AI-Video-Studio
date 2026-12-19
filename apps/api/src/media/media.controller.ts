import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import {
  type AddKidsVoice,
  addKidsVoiceSchema,
  type GenerateMedia,
  generateMediaSchema,
  type KidsVoicesQuery,
  kidsVoicesQuerySchema,
  idSchema,
  MEDIA_ROLES,
  selectMediaSchema,
  z,
} from '@uvs/validation';
import type { Request, Response } from 'express';
import { MAX_SCENES } from '@uvs/shared-types';
import { sendText } from '../common/download.js';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { MediaService } from './media.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller()
export class MediaController {
  constructor(private readonly svc: MediaService) {}

  @Get('voices')
  voices() {
    return this.svc.voices();
  }

  /** Kids' voices from the provider's library for a language (free to use, with samples). */
  @Get('voices/kids')
  kidsVoices(@Query(new ZodPipe(kidsVoicesQuerySchema)) q: KidsVoicesQuery) {
    return this.svc.kidsVoices(q.language);
  }

  /** Adds a voice from that list to the provider account, so it can narrate. */
  @Post('voices/kids/add')
  @HttpCode(201)
  addKidsVoice(@Body(new ZodPipe(addKidsVoiceSchema)) dto: AddKidsVoice) {
    return this.svc.addKidsVoice(dto);
  }

  /** 202. Requires a traceable script version and, for factual content, current verification. */
  @Post('script-versions/:id/media/generate')
  @HttpCode(202)
  generate(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(generateMediaSchema)) dto: GenerateMedia,
    @Req() req: Request,
  ) {
    return this.svc.generate(auth.userId, id, dto, req.requestId);
  }

  /** Subtitles with planned timing, before a render. */
  @Get('script-versions/:id/subtitles.srt')
  async srt(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { body, filename } = await this.svc.plannedSrt(auth.userId, id);
    return sendText(res, body, filename, 'application/x-subrip');
  }

  /** Everything needed to make and post the video, as one Markdown document. */
  @Get('script-versions/:id/package.md')
  async package(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { body, filename } = await this.svc.contentPackage(auth.userId, id);
    return sendText(res, body, filename, 'text/markdown');
  }

  @Get('script-versions/:id/media')
  get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.get(auth.userId, id);
  }

  @Put('script-versions/:id/media/:scene/:role')
  select(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Param(
      'scene',
      new ZodPipe(
        z.coerce
          .number()
          .int()
          .min(-1)
          .max(MAX_SCENES - 1),
      ),
    )
    scene: number,
    @Param('role', new ZodPipe(z.enum(MEDIA_ROLES))) role: (typeof MEDIA_ROLES)[number],
    @Body(new ZodPipe(selectMediaSchema)) dto: { assetId: string },
  ) {
    return this.svc.select(auth.userId, id, scene, role, dto.assetId);
  }
}
