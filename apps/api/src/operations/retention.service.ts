import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { PrismaClient } from '@uvs/database';
import type { Logger } from '@uvs/logger';
import type { ObjectStorage } from '@uvs/storage';
import { API_CONFIG, type ApiConfig } from '../config/app-config.js';
import { LOGGER, PRISMA, STORAGE } from '../infra/tokens.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** How long each kind of leftover is kept before the sweep removes it (P14-QA-03). */
export const RETENTION = {
  /** OAuth states live 10 minutes; a used or expired one is kept a day for debugging. */
  oauthStateMs: DAY,
  /** Ended logins (expired or signed out) are kept 30 days for the security history. */
  sessionMs: 30 * DAY,
  /** An upload that never completed is abandoned after a day; its partial object is removed. */
  pendingUploadMs: DAY,
  /** A failed generation keeps its object a week so the error can be looked at. */
  failedAssetMs: 7 * DAY,
  /** Deleted assets: the row stays as a tombstone (provenance), the object is removed again in case it was missed. */
  deletedAssetMs: 30 * DAY,
} as const;

export interface RetentionResult {
  oauthStates: number;
  sessions: number;
  abandonedUploads: number;
  failedAssets: number;
  purgedObjects: number;
}

const BATCH = 200;

/**
 * Removes data that has outlived its purpose. Idempotent and safe to run from several API
 * replicas at once: every step is a conditional delete or update, and a missing object is fine.
 * Assets that any scene, video or selection still references are never touched.
 */
@Injectable()
export class RetentionService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(LOGGER) private readonly logger: Logger,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  onApplicationBootstrap() {
    const minutes = this.config.RETENTION_INTERVAL_MIN;
    if (!minutes || this.config.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.run();
      if (Object.values(result).some(Boolean)) this.logger.info({ result }, 'retention sweep');
    } catch (err) {
      this.logger.warn({ err }, 'retention sweep failed');
    } finally {
      this.running = false;
    }
  }

  async run(now = new Date()): Promise<RetentionResult> {
    const before = (ms: number) => new Date(now.getTime() - ms);

    const oauthStates = await this.prisma.oAuthState.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: before(RETENTION.oauthStateMs) } },
          { usedAt: { lt: before(RETENTION.oauthStateMs) } },
        ],
      },
    });

    // Refresh tokens go with their session (cascade).
    const sessions = await this.prisma.session.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: before(RETENTION.sessionMs) } },
          { revokedAt: { lt: before(RETENTION.sessionMs) } },
        ],
      },
    });

    const unused = {
      selections: { none: {} },
      videoOutputs: { none: {} },
      videoPosters: { none: {} },
      videoSubtitles: { none: {} },
      sceneVisuals: { none: {} },
      sceneVoices: { none: {} },
    } as const;

    const abandonedUploads = await this.retire(
      {
        status: 'PENDING_UPLOAD',
        createdAt: { lt: before(RETENTION.pendingUploadMs) },
        ...unused,
      },
      now,
    );
    const failedAssets = await this.retire(
      { status: 'FAILED', updatedAt: { lt: before(RETENTION.failedAssetMs) }, ...unused },
      now,
    );

    // Tombstones keep their row, but their object must be gone. Re-deleting is harmless.
    let purgedObjects = 0;
    // A JSON-path filter cannot express "key is absent", so this one query is raw SQL.
    const deleted = await this.prisma.$queryRaw<
      { id: string; storageKey: string; metadata: Record<string, unknown> }[]
    >`SELECT "id", "storageKey", "metadata" FROM "Asset"
      WHERE "status" = 'DELETED' AND "deletedAt" < ${before(RETENTION.deletedAssetMs)}
        AND NOT ("metadata" ? 'purgedAt')
      ORDER BY "deletedAt" LIMIT ${BATCH}`;
    for (const a of deleted) {
      if (!(await this.removeObject(a.storageKey))) continue;
      const metadata = { ...a.metadata, purgedAt: now.toISOString() };
      await this.prisma.asset.update({ where: { id: a.id }, data: { metadata } });
      purgedObjects++;
    }

    return {
      oauthStates: oauthStates.count,
      sessions: sessions.count,
      abandonedUploads,
      failedAssets,
      purgedObjects,
    };
  }

  /** Deletes the objects of matching unreferenced assets and marks them DELETED. */
  private async retire(
    where: NonNullable<Parameters<PrismaClient['asset']['findMany']>[0]>['where'],
    now: Date,
  ): Promise<number> {
    const assets = await this.prisma.asset.findMany({
      where,
      select: { id: true, storageKey: true },
      take: BATCH,
    });
    let n = 0;
    for (const a of assets) {
      if (!(await this.removeObject(a.storageKey))) continue;
      // Conditional on the same filter, so an upload that completed meanwhile is left alone.
      const res = await this.prisma.asset.updateMany({
        where: { ...where, id: a.id },
        data: { status: 'DELETED', deletedAt: now },
      });
      n += res.count;
    }
    return n;
  }

  private async removeObject(key: string): Promise<boolean> {
    try {
      await this.storage.delete(key);
      return true;
    } catch (err) {
      this.logger.warn({ err, key }, 'retention: object delete failed; will retry next sweep');
      return false;
    }
  }
}
