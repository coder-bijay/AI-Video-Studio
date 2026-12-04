import { Controller, Get, Header, NotFoundException, Req, UnauthorizedException, type OnModuleInit } from '@nestjs/common';
import type { Request } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { config, Db, Public, Queues } from '../common/common';
import { cached, databaseCollector, queueCollector, registry } from './metrics';

const SCRAPE_CACHE_MS = 15_000;
let registered = false;

/** Compares digests so the check takes the same time whatever the token length. */
export function tokenMatches(header: string | undefined, expected: string): boolean {
  if (!expected) return false;
  const presented = /^Bearer (.+)$/.exec(header ?? '')?.[1] ?? '';
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(presented), digest(expected));
}

/** Phase 13 — Prometheus scrape endpoint. Disabled (404) unless METRICS_TOKEN is set. */
@Controller('ops')
export class MetricsController implements OnModuleInit {
  constructor(
    private readonly db: Db,
    private readonly queues: Queues,
  ) {}

  /** Collectors are wired when the app boots (not on construction), once per process. */
  onModuleInit() {
    if (registered) return;
    registered = true;
    registry.collect(cached(SCRAPE_CACHE_MS, queueCollector(this.queues.client.connection)));
    registry.collect(cached(SCRAPE_CACHE_MS, databaseCollector(this.db.client)));
  }

  @Public()
  @Get('metrics')
  @Header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('cache-control', 'no-store')
  async metrics(@Req() req: Request) {
    if (!config.METRICS_TOKEN) throw new NotFoundException();
    if (!tokenMatches(req.get('authorization'), config.METRICS_TOKEN)) throw new UnauthorizedException();
    return registry.render();
  }
}
