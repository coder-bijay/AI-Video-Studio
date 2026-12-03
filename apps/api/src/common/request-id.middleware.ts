import { randomUUID } from 'node:crypto';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const VALID_ID = /^[A-Za-z0-9._-]{1,128}$/;

declare module 'express' {
  interface Request {
    requestId?: string;
  }
}

/** Accept a well-formed inbound x-request-id or mint one; echo it back for correlation. */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const inbound = req.header('x-request-id');
    const id = inbound && VALID_ID.test(inbound) ? inbound : randomUUID();
    req.requestId = id;
    res.setHeader('x-request-id', id);
    next();
  }
}
