import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import { resolveRequestLocale } from './accept-language';

const ACCEPT_LANGUAGE_HEADER = 'accept-language';

@Injectable()
export class AcceptLanguageMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    const incoming = req.headers[ACCEPT_LANGUAGE_HEADER];
    const raw = Array.isArray(incoming) ? incoming[0] : incoming;
    req.locale = resolveRequestLocale(raw);
    next();
  }
}
