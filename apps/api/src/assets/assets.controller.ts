import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  confirmUploadSchema,
  type CreateUpload,
  createUploadSchema,
  idSchema,
  type ListAssetsQuery,
  listAssetsQuerySchema,
  type UpdateAsset,
  updateAssetSchema,
} from '@uvs/validation';
import { type AuthContext, CurrentUser } from '../common/auth-context.js';
import { ZodPipe } from '../common/zod-validation.pipe.js';
import { AssetsService } from './assets.service.js';

const idPipe = new ZodPipe(idSchema);

@Controller('assets')
export class AssetsController {
  constructor(private readonly svc: AssetsService) {}

  @Post('upload-url')
  createUpload(
    @CurrentUser() auth: AuthContext,
    @Body(new ZodPipe(createUploadSchema)) dto: CreateUpload,
  ) {
    return this.svc.createUpload(auth.userId, dto);
  }

  @Post('confirm')
  @HttpCode(200)
  confirm(
    @CurrentUser() auth: AuthContext,
    @Body(new ZodPipe(confirmUploadSchema)) dto: { assetId: string },
  ) {
    return this.svc.confirm(auth.userId, dto.assetId);
  }

  @Get()
  list(
    @CurrentUser() auth: AuthContext,
    @Query(new ZodPipe(listAssetsQuerySchema)) q: ListAssetsQuery,
  ) {
    return this.svc.list(auth.userId, q);
  }

  @Get(':id')
  get(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.get(auth.userId, id);
  }

  /** Measure the video's length, frame and cut rhythm again (P24-03). */
  @Post(':id/analyse')
  @HttpCode(202)
  analyse(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    return this.svc.analyse(auth.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() auth: AuthContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(updateAssetSchema)) dto: UpdateAsset,
  ) {
    return this.svc.update(auth.userId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() auth: AuthContext, @Param('id', idPipe) id: string) {
    await this.svc.remove(auth.userId, id);
  }
}
