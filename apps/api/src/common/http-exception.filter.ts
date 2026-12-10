import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import type { Logger } from '@uvs/logger';
import { StorageNotConfiguredError } from '@uvs/storage';
import type { Request, Response } from 'express';
import { LOGGER } from '../infra/tokens.js';
import type { ApiErrorBody } from './errors.js';

const DEFAULT_CODES: Partial<Record<number, string>> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'RATE_LIMITED',
};

/** Normalizes errors to ApiErrorBody. Unknown errors become a generic 500 (no internals leak). */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(@Inject(LOGGER) private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: ApiErrorBody = { code: 'INTERNAL_ERROR', message: 'Unexpected error' };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      if (typeof r === 'object' && 'code' in r) {
        body = r as ApiErrorBody;
      } else {
        const raw = typeof r === 'string' ? r : (r as { message?: unknown }).message;
        const message = Array.isArray(raw)
          ? raw.map(String).join('; ')
          : typeof raw === 'string'
            ? raw
            : exception.message;
        body = { code: DEFAULT_CODES[status] ?? 'HTTP_ERROR', message };
      }
    } else if (exception instanceof StorageNotConfiguredError) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      body = { code: 'STORAGE_NOT_CONFIGURED', message: exception.message };
    } else {
      this.logger.error(
        { err: exception, requestId: req.requestId, path: req.path },
        'unhandled error',
      );
    }
    res.status(status).json({ ...body, requestId: req.requestId });
  }
}
