import { readableIssues } from '@avs/validation';
import {
  BadRequestException,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Global,
  Injectable,
  Module,
  OnModuleDestroy,
  PipeTransform,
  ServiceUnavailableException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import type { ZodSchema } from 'zod';
import { loadConfig, storageConfigured } from '@avs/config';
import { getPrisma, type JobType, type PrismaClient } from '@avs/database';
import { createLogger } from '@avs/logger';
import { createRedis, QueueClient, type JobMap, type JobName } from '@avs/queue';
import { createStockImageProvider, createTextProvider, createVoiceProvider } from '@avs/ai-core';
import { ObjectStorage } from '@avs/storage';
import { SessionStore } from '../auth/sessions';

export const config = loadConfig();
export const logger = createLogger('api');

/* -------------------------- Infrastructure -------------------------- */

@Injectable()
export class Db implements OnModuleDestroy {
  readonly client: PrismaClient = getPrisma();
  async onModuleDestroy() {
    await this.client.$disconnect();
  }
}

@Injectable()
export class Queues implements OnModuleDestroy {
  readonly client = new QueueClient(createRedis(config.REDIS_URL));
  async onModuleDestroy() {
    await this.client.close();
  }
}

export const STORAGE_MISSING =
  'File storage is not set up yet, so photos, clips and videos cannot be saved. Add the S3_* storage settings on the server (see docs/deploy-vercel-render.md).';

/** Refuses at once, instead of a job failing after minutes of retries, when no bucket is configured. */
export function requireStorage(cfg: Parameters<typeof storageConfigured>[0] = config): void {
  if (!storageConfigured(cfg)) throw new ServiceUnavailableException(STORAGE_MISSING);
}

@Injectable()
export class Storage {
  readonly client = new ObjectStorage({
    endpoint: config.S3_ENDPOINT,
    region: config.S3_REGION,
    bucket: config.S3_BUCKET,
    accessKeyId: config.S3_ACCESS_KEY,
    secretAccessKey: config.S3_SECRET_KEY,
    publicEndpoint: config.S3_PUBLIC_ENDPOINT || undefined,
  });
}

@Injectable()
export class AI {
  readonly text = createTextProvider(config);
  /** Null when no voice is set up (VOICE_PROVIDER / ELEVENLABS_API_KEY). */
  readonly voice = createVoiceProvider(config);
  /** Null when STOCK_IMAGE_PROVIDER=none. */
  readonly stock = createStockImageProvider(config);
}

/** Creates a GenerationJob row and enqueues it; long tasks return 202 + jobId. */
@Injectable()
export class JobsService {
  constructor(
    private readonly db: Db,
    private readonly queues: Queues,
  ) {}

  async start<N extends JobName>(
    ownerId: string,
    type: JobType,
    name: N,
    entity: { type: string; id: string },
    extra: Omit<JobMap[N], 'schemaVersion' | 'correlationId' | 'ownerId' | 'entityId' | 'jobId'>,
    opts: { delay?: number } = {},
  ) {
    const correlationId = randomUUID();
    const job = await this.db.client.generationJob.create({
      data: { ownerId, type, entityType: entity.type, entityId: entity.id, correlationId },
    });
    const payload = { schemaVersion: 1, correlationId, ownerId, entityId: entity.id, jobId: job.id, ...extra } as JobMap[N];
    try {
      await this.queues.client.enqueue(name, payload, opts);
    } catch (e) {
      await this.db.client.generationJob.update({ where: { id: job.id }, data: { status: 'FAILED', error: 'Queue unavailable' } });
      logger.error('enqueue failed', { jobId: job.id, err: (e as Error).message });
      throw new BadRequestException('Job queue is unavailable. Is Redis running?');
    }
    return { jobId: job.id, status: job.status };
  }
}

@Global()
@Module({ providers: [Db, Queues, Storage, AI, JobsService], exports: [Db, Queues, Storage, AI, JobsService] })
export class CoreModule {}

/* ------------------------------ Auth -------------------------------- */

export interface AuthUser {
  id: string;
  email: string;
}

const PUBLIC = 'isPublic';
export const Public = () => SetMetadata(PUBLIC, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest<Request & { user: AuthUser }>().user;
});

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly sessions: SessionStore;
  constructor(
    private readonly reflector: Reflector,
    db: Db,
  ) {
    this.sessions = new SessionStore(db.client, config.JWT_REFRESH_SECRET);
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();

    // CSRF: cookies are SameSite=strict, and mutating requests must carry a custom header
    // that cross-site forms cannot set.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-requested-with') !== 'avs') {
      throw new ForbiddenException('Missing CSRF header');
    }
    const token = req.cookies?.['avs_access'] as string | undefined;
    if (!token) throw new UnauthorizedException();
    let p: { sub: string; email: string; sid?: string };
    try {
      p = jwt.verify(token, config.JWT_ACCESS_SECRET) as typeof p;
    } catch {
      throw new UnauthorizedException();
    }
    // Access tokens die with their session (logout, reuse detection, expiry).
    if (!p.sid || !(await this.sessions.isActive(p.sid, p.sub))) throw new UnauthorizedException();
    req.user = { id: p.sub, email: p.email };
    return true;
  }
}

/* --------------------------- Validation ----------------------------- */

export class ZodPipe<T> implements PipeTransform {
  constructor(private readonly schema: ZodSchema<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value);
    // A plain sentence people can act on, plus the per-field details for forms.
    if (!r.success) throw new BadRequestException({ message: readableIssues(r.error), ...r.error.flatten() });
    return r.data;
  }
}
