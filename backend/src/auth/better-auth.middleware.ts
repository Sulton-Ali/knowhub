import { Inject, Injectable, type NestMiddleware } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { toNodeHandler } from 'better-auth/node';

import { BETTER_AUTH } from './auth.constants';
import type { KnowHubAuth } from './create-better-auth';

@Injectable()
export class BetterAuthMiddleware implements NestMiddleware {
  private readonly nodeHandler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;

  constructor(@Inject(BETTER_AUTH) auth: KnowHubAuth) {
    this.nodeHandler = toNodeHandler(auth);
  }

  use(req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void): void {
    const url = req.url ?? '';
    if (!url.startsWith('/auth')) {
      next();
      return;
    }
    void this.nodeHandler(req, res);
  }
}
