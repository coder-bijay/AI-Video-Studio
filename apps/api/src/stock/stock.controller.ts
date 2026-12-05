import { BadGatewayException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, NotFoundException, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import { StockRateLimitedError, type StockImage, type StockImageProvider } from '@avs/ai-core';
import { StockImportSchema, StockSearchSchema } from '@avs/validation';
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
      const r = await provider.search(q.q, { page: q.page, orientation: q.orientation });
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
      { projectId: b.projectId, provider: b.provider, externalId: b.externalId },
    );
  }
}
