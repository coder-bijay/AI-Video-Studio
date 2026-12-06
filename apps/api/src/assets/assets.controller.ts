import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Query, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { ALLOWED_UPLOAD_MIME, MAX_UPLOAD_BYTES } from '@avs/storage';
import { ConfirmUploadSchema as Confirm, UploadUrlSchema } from '@avs/validation';
import { config, CurrentUser, Db, logger, Queues, requireStorage, Storage, ZodPipe, type AuthUser } from '../common/common';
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
  /** off | clamav (MALWARE_SCAN). A property so tests can switch it. */
  scanMode: 'off' | 'clamav' = config.MALWARE_SCAN;

  constructor(
    private readonly db: Db,
    private readonly storage: Storage,
    private readonly queues: Queues,
  ) {}

  /** Signed upload to a private bucket. The video worker re-sniffs magic bytes before use. */
  @Post('upload-url')
  async uploadUrl(@CurrentUser() u: AuthUser, @Body(new ZodPipe(UploadUrlSchema)) b: z.infer<typeof UploadUrlSchema>) {
    if (!ALLOWED_UPLOAD_MIME.has(b.mimeType)) throw new BadRequestException('Unsupported file type');
    if (b.size > MAX_UPLOAD_BYTES) throw new BadRequestException('File is too large');
    requireStorage();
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
    if (a.confirmed || a.scanStatus !== 'NOT_SCANNED') throw new BadRequestException('Asset already confirmed');
    if (this.scanMode === 'off') return this.db.client.asset.update({ where: { id: a.id }, data: { confirmed: true, checksum: b.checksum } });

    // Malware scan first: the asset stays unusable (confirmed=false) until the worker finds it clean.
    const pending = await this.db.client.asset.update({ where: { id: a.id }, data: { checksum: b.checksum, scanStatus: 'PENDING' } });
    try {
      await this.queues.client.enqueueAssetScan({ schemaVersion: 1, correlationId: randomUUID(), ownerId: u.id, assetId: a.id });
    } catch (e) {
      logger.error('asset scan enqueue failed', { assetId: a.id, err: (e as Error).message });
      await this.db.client.asset.update({ where: { id: a.id }, data: { scanStatus: 'NOT_SCANNED' } });
      throw new ServiceUnavailableException('The malware scan could not be queued. Try confirming again shortly.');
    }
    return pending;
  }

  @Get()
  list(
    @CurrentUser() u: AuthUser,
    @Query('projectId') projectId?: string,
    @Query('type') type?: string,
    @Query('tag') tag?: string,
    @Query('include') include?: string,
  ) {
    return this.db.client.asset.findMany({
      where: {
        ownerId: u.id,
        // Usable assets only, unless the Media Library asks to also see uploads being scanned or refused.
        ...(include === 'scanning' ? { OR: [{ confirmed: true }, { scanStatus: { in: ['PENDING', 'INFECTED', 'FAILED'] } }] } : { confirmed: true }),
        ...(projectId ? { projectId } : {}),
        ...(type ? { type: type as 'IMAGE' } : {}),
        ...(tag ? { tags: { has: tag } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      // How many video scenes use each file: the library shows "used in a video" and only offers Delete when unused.
      include: { _count: { select: { scenes: true } } },
    });
  }

  /** Short-lived signed URL for previewing one of your own assets (private bucket). */
  @Get(':id/url')
  async url(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const a = await this.db.client.asset.findFirst({ where: { id, ownerId: u.id, confirmed: true } });
    if (!a) throw new NotFoundException('Asset not found');
    return { url: await this.storage.client.downloadUrl(a.storageKey, 600), expiresInSec: 600, type: a.type, mimeType: a.mimeType };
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
