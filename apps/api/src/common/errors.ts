import { HttpException, HttpStatus } from '@nestjs/common';

/** Error body shape for every API error: stable machine code + human message. */
export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
  requestId?: string | undefined;
}

export class AppError extends HttpException {
  constructor(status: HttpStatus, code: string, message: string, details?: unknown) {
    super({ code, message, details } satisfies ApiErrorBody, status);
  }
}

export const notFound = (entity: string) =>
  new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', `${entity} not found`);
export const unauthorized = (message = 'Authentication required') =>
  new AppError(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', message);
export const forbidden = (code: string, message: string) =>
  new AppError(HttpStatus.FORBIDDEN, code, message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.CONFLICT, code, message, details);
