import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { ALLOWED_UPLOAD_MIME, MAX_UPLOAD_BYTES } from '@avs/storage';
import { ConfirmUploadSchema as Confirm, UploadUrlSchema } from '@avs/validation';
import { CurrentUser, Db, Storage, ZodPipe, type AuthUser } from '../common/common';
import { ownedProject } from '../common/ownership';

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'text/vtt': 'vtt',
};
const TYPE: Record<string, 'IMAGE' | 'AUDIO' | 'VIDEO' | 'SUBTITLE'> = {
  'image/png': 'IMAGE',
  'image/jpeg': 'IMAGE',
  'image/webp': 'IMAGE',
  'audio/mpeg': 'AUDIO',
  'audio/wav': 'AUDIO',
  'video/mp4': 'VIDEO',
  'text/vtt': 'SUBTITLE',
};

@Controller('assets')
export class AssetsController {
  constructor(
    private readonly db: Db,
    private readonly storage: Storage,
  ) {}

  /** Signed upload to a private bucket. The video worker re-sniffs magic bytes before use. */
  @Post('upload-url')
  async uploadUrl(@CurrentUser() u: AuthUser, @Body(new ZodPipe(UploadUrlSchema)) b: z.infer<typeof UploadUrlSchema>) {
    if (!ALLOWED_UPLOAD_MIME.has(b.mimeType)) throw new BadRequestException('Unsupported file type');
    if (b.size > MAX_UPLOAD_BYTES) throw new BadRequestException('File is too large');
    await ownedProject(this.db.client, u.id, b.projectId);
    const key = this.storage.client.keyFor(u.id, b.projectId, EXT[b.mimeType] ?? 'bin');
    const asset = await this.db.client.asset.create({
      data: {
        ownerId: u.id,
        projectId: b.projectId,
        type: TYPE[b.mimeType] ?? 'IMAGE',
        storageKey: key,
        mimeType: b.mimeType,
        size: b.size,
        checksum: '',
        provider: 'user-upload',
        license: b.license,
        sourceUrl: b.sourceUrl,
        tags: b.tags,
      },
    });
    return { assetId: asset.id, uploadUrl: await this.storage.client.uploadUrl(key, b.mimeType) };
  }

  @Post('confirm')
  async confirm(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Confirm)) b: z.infer<typeof Confirm>) {
    const a = await this.db.client.asset.findFirst({ where: { id: b.assetId, ownerId: u.id } });
    if (!a) throw new NotFoundException('Asset not found');
    if (a.confirmed) throw new BadRequestException('Asset already confirmed');
    return this.db.client.asset.update({ where: { id: a.id }, data: { confirmed: true, checksum: b.checksum } });
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query('projectId') projectId?: string, @Query('type') type?: string, @Query('tag') tag?: string) {
    return this.db.client.asset.findMany({
      where: {
        ownerId: u.id,
        confirmed: true,
        ...(projectId ? { projectId } : {}),
        ...(type ? { type: type as 'IMAGE' } : {}),
        ...(tag ? { tags: { has: tag } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  /** Short-lived signed URL for previewing one of your own assets (private bucket). */
  @Get(':id/url')
  async url(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const a = await this.db.client.asset.findFirst({ where: { id, ownerId: u.id, confirmed: true } });
    if (!a) throw new NotFoundException('Asset not found');
    return { url: await this.storage.client.downloadUrl(a.storageKey, 600), expiresInSec: 600 };
  }

  @Delete(':id')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const a = await this.db.client.asset.findFirst({ where: { id, ownerId: u.id }, include: { _count: { select: { scenes: true } } } });
    if (!a) throw new NotFoundException('Asset not found');
    if (a._count.scenes > 0) throw new BadRequestException('Asset is used by a video revision and cannot be deleted');
    // Object first: if storage fails nothing changes and the user can retry; S3 deletes are idempotent.
    await this.storage.client.delete(a.storageKey);
    await this.db.client.asset.delete({ where: { id } });
    return { ok: true };
  }
}
