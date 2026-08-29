import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable, from, switchMap } from 'rxjs';

import { AUDITED_METADATA_KEY, type AuditedMetadata } from './decorators/audited.decorator';
import { AuditService } from './audit.service';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const metadata = this.reflector.get<AuditedMetadata | undefined>(
      AUDITED_METADATA_KEY,
      context.getHandler(),
    );

    if (!metadata) {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<Request>();

    return next.handle().pipe(
      switchMap((result) =>
        from(
          (async () => {
            const targetId =
              metadata.targetIdParam !== undefined
                ? (req.params[metadata.targetIdParam] as string | undefined)
                : undefined;
            const resultAfter =
              result && typeof result === 'object'
                ? (result as Record<string, unknown>)
                : undefined;
            // `auditAfterExtra` (`express.d.ts`) merges in a side effect the response
            // body alone does not describe — e.g. a teacher-profile demotion on top of
            // the role SET a role revoke already returns. `undefined`/unset for every
            // other `@Audited` handler today, same as omitting it altogether.
            const extraAfter = req.auditAfterExtra ?? undefined;
            const after =
              resultAfter === undefined && extraAfter === undefined
                ? null
                : { ...resultAfter, ...extraAfter };
            await this.audit.writeFromRequest(req, {
              action: metadata.action,
              targetType: metadata.targetType,
              targetId: targetId ?? null,
              // Set by the handler itself before it mutates, when `after` (the response
              // body) alone does not describe the change — e.g. a role SET before a
              // grant/revoke (`express.d.ts`). `undefined` for every other `@Audited`
              // handler today, same as omitting `before` altogether.
              before: req.auditBefore ?? null,
              after,
            });
            return result;
          })(),
        ),
      ),
    );
  }
}
