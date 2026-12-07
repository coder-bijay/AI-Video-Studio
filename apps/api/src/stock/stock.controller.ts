import {
  BadGatewayException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import type { z } from 'zod';
import { findPublicDomainPhoto, rankLibrary, StockRateLimitedError, suggestPublicDomainPhotos, type StockImage, type StockImageProvider } from '@avs/ai-core';
import { StockAutoPickSchema, StockImportSchema, StockSearchSchema, StockSuggestSchema } from '@avs/validation';
import { AI, CurrentUser, Db, JobsService, logger, requireStorage, ZodPipe, type AuthUser } from '../common/common';
import { ownedProject } from '../common/ownership';

/** What the browser sees: no full-size URL, since imports go by id and the worker looks the URL up. */
export function publicStockImage(img: StockImage) {
  const { url: _url, ...rest } = img;
  return rest;
}

export function stockError(e: unknown, provider: string): never {
  if (e instanceof StockRateLimitedError)
    throw new HttpException(
      { statusCode: 429, message: `Too many stock image searches right now${e.retryAfterSec ? `; try again in ${e.retryAfterSec}s` : ''}.` },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  logger.warn('stock search failed', { provider, err: (e as Error).message });
  throw new BadGatewayException('Could not reach the stock image library. Try again shortly.');
}

/**
 * Phase 8 — free, openly licensed stock images (Openverse). Only licences that allow commercial
 * use and changes are offered; imports run as a job (202) that downloads through an SSRF-safe
 * fetch and stores the creator, licence and link with the asset.
 */
@Controller('stock-images')
export class StockController {
  constructor(
    private readonly db: Db,
    private readonly ai: AI,
    private readonly jobs: JobsService,
  ) {}

  private provider(): StockImageProvider {
    if (!this.ai.stock) throw new NotFoundException('Stock images are turned off on this server (STOCK_IMAGE_PROVIDER=none).');
    return this.ai.stock;
  }

  @Get()
  async search(@Query(new ZodPipe(StockSearchSchema)) q: z.infer<typeof StockSearchSchema>) {
    const provider = this.provider();
    try {
      // Public domain only, always: nothing in a video may be claimable (docs/media-rights.md).
      const r = await provider.search(q.q, { page: q.page, orientation: q.orientation, publicDomainOnly: true });
      return { provider: provider.name, ...r, results: r.results.map(publicStockImage) };
    } catch (e) {
      stockError(e, provider.name);
    }
  }

  @Post('import')
  @HttpCode(202)
  async import(@CurrentUser() u: AuthUser, @Body(new ZodPipe(StockImportSchema)) b: z.infer<typeof StockImportSchema>) {
    this.provider();
    requireStorage();
    await ownedProject(this.db.client, u.id, b.projectId);
    return this.jobs.start(
      u.id,
      'IMPORT_ASSET',
      'import-asset',
      { type: 'Project', id: b.projectId },
      { projectId: b.projectId, provider: b.provider, externalId: b.externalId, publicDomainOnly: true },
    );
  }

  /**
   * Picks the public domain photo that best fits one scene (keywords from its description, then the
   * topic) and imports it as a job, refusing anything that is not public domain on the live record.
   */
  @Post('auto-pick')
  @HttpCode(202)
  async autoPick(@CurrentUser() u: AuthUser, @Body(new ZodPipe(StockAutoPickSchema)) b: z.infer<typeof StockAutoPickSchema>) {
    const provider = this.provider();
    requireStorage();
    await ownedProject(this.db.client, u.id, b.projectId);
    let img: StockImage | null;
    try {
      img = await findPublicDomainPhoto(provider, b.sceneText, b.topic, new Set(b.exclude));
    } catch (e) {
      stockError(e, provider.name);
    }
    if (!img)
      throw new NotFoundException('No public domain photo matches this scene. Try other words in the scene, upload your own, or keep the animated background.');
    const job = await this.jobs.start(
      u.id,
      'IMPORT_ASSET',
      'import-asset',
      { type: 'Project', id: b.projectId },
      { projectId: b.projectId, provider: 'openverse' as const, externalId: img.id, publicDomainOnly: true },
    );
    return { ...job, image: publicStockImage(img) };
  }

  /**
   * What fits one scene: the owner's own photos and clips whose tags match, then public domain
   * photos that match. Nothing unrelated is offered. Stock is skipped (not an error) when off or busy.
   */
  @Post('suggest')
  @HttpCode(200)
  async suggest(@CurrentUser() u: AuthUser, @Body(new ZodPipe(StockSuggestSchema)) b: z.infer<typeof StockSuggestSchema>) {
    await ownedProject(this.db.client, u.id, b.projectId);
    const mine = await this.db.client.asset.findMany({
      where: { ownerId: u.id, projectId: b.projectId, confirmed: true, type: { in: ['IMAGE', 'VIDEO'] }, NOT: { provider: 'ffmpeg' } },
      select: { id: true, type: true, tags: true, license: true, provider: true },
      take: 500,
    });
    const library = rankLibrary(mine, `${b.sceneText} ${b.topic}`)
      .slice(0, 8)
      .map((x) => ({ assetId: x.asset.id, type: x.asset.type, tags: x.asset.tags, license: x.asset.license, score: x.score }));
    let stock: (ReturnType<typeof publicStockImage> & { score: number })[] = [];
    let stockNote: string | null = null;
    if (this.ai.stock) {
      try {
        stock = (await suggestPublicDomainPhotos(this.ai.stock, b.sceneText, b.topic, { exclude: new Set(b.exclude) })).map((x) => ({
          ...publicStockImage(x.image),
          score: x.score,
        }));
      } catch (e) {
        stockNote = e instanceof StockRateLimitedError ? 'The free photo library is busy; try again in a minute.' : 'Could not reach the free photo library.';
        logger.warn('stock suggest failed', { err: (e as Error).message });
      }
    }
    return { library, stock, stockNote };
  }

  /** The library asset made from one imported work, once its import finished. */
  @Get('imported/:externalId')
  async imported(@CurrentUser() u: AuthUser, @Param('externalId', ParseUUIDPipe) externalId: string, @Query('projectId') projectId: string) {
    await ownedProject(this.db.client, u.id, projectId);
    const a = await this.db.client.asset.findFirst({
      where: { ownerId: u.id, projectId, provider: 'openverse', confirmed: true, generation: { path: ['stock', 'externalId'], equals: externalId } },
      select: { id: true, license: true, sourceUrl: true },
    });
    if (!a) throw new NotFoundException('Not imported yet');
    return { assetId: a.id, license: a.license, sourceUrl: a.sourceUrl };
  }
}
