import { randomUUID } from 'node:crypto';

import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const REQUEST_ID_HEADER = 'x-request-id';

function normalizeRequestId(value: string | undefined): string {
  const trimmed = value?.trim();
  if (trimmed && trimmed.length <= 128) {
    return trimmed;
  }
  return randomUUID();
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.headers[REQUEST_ID_HEADER];
    const raw = Array.isArray(incoming) ? incoming[0] : incoming;
    const requestId = normalizeRequestId(raw);

    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  }
}
