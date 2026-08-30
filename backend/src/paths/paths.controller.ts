import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import {
  completePathItemRequestSchema,
  createPathRequestSchema,
  ErrorCode,
  pathDetailResponseSchema,
  pathItemCompletionSchema,
  pathItemsResponseSchema,
  pathListQuerySchema,
  pathAuthoringItemSchema,
  pathMineQuerySchema,
  pathMineResponseSchema,
  pathProgressResponseSchema,
  pathsResponseSchema,
  patchPathRequestSchema,
  putPathItemsRequestSchema,
  type CreatePathRequest,
  type PatchPathRequest,
  type PutPathItemsRequest,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { throwPathDomainError } from './paths-domain.error';
import { parseOptionalQueryLocale } from './paths-query-locale';
import { zodErrorToValidationFields } from './paths-validation';
import { PathsService } from './paths.service';

@Controller('paths')
export class PathsController {
  constructor(private readonly paths: PathsService) {}

  private resolveRequestedLocale(
    req: Request,
    queryLocale: ReturnType<typeof parseOptionalQueryLocale>,
  ) {
    return queryLocale ?? req.locale;
  }

  @Public()
  @Get()
  async list(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = pathListQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.paths.listPublished(parsed.data, req.locale, req.knowHubUserId);
    return pathsResponseSchema.parse(page);
  }

  @Auth('teacher')
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: CreatePathRequest) {
    const parsed = createPathRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const item = await this.paths.createPath(req.knowHubUserId!, parsed.data);
    return pathAuthoringItemSchema.parse(item);
  }

  @Get(':id/progress')
  async progress(@Req() req: Request, @Param('id', ParseUUIDPipe) pathId: string) {
    const result = await this.paths.getProgress(req.knowHubUserId!, pathId);
    return pathProgressResponseSchema.parse(result);
  }

  @Patch(':id')
  async patch(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) pathId: string,
    @Body() body: PatchPathRequest,
  ) {
    const parsed = patchPathRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const item = await this.paths.patchPath(req.knowHubUserId!, pathId, parsed.data);
    return pathAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Put(':id/items')
  async replaceItems(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) pathId: string,
    @Body() body: PutPathItemsRequest,
  ) {
    const parsed = putPathItemsRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const items = await this.paths.replaceItems(
      req.knowHubUserId!,
      pathId,
      parsed.data,
      req.locale,
    );
    return pathItemsResponseSchema.parse({ items });
  }

  /** `05-API.md`'s "Completions" note — auth: any authenticated user, no `@Auth()` role
   * needed (same "student+" surface as `progress` above, which also carries no role
   * decorator). `content` items only; `test` items complete automatically on a pass. */
  @Post(':id/items/:itemId/complete')
  @HttpCode(200)
  async completeItem(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) pathId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() body: unknown,
  ) {
    const parsed = completePathItemRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const result = await this.paths.completeItem(req.knowHubUserId!, pathId, itemId);
    return pathItemCompletionSchema.parse(result);
  }

  /**
   * `GET /paths/mine` — the caller's own paths, every status, `latestReview`/`items`
   * included (owner ruling, 2026-08-30, P7-T21b — docs/05-API.md § Learning paths).
   * Declared BEFORE `@Get(':slug')` below — a static `mine` segment must be routed before
   * the `:slug` param route or Nest matches `:slug = 'mine'` first, the same ordering
   * `LibraryController` uses for its own `mine`/`:id` pair.
   */
  @Auth('teacher')
  @Get('mine')
  async listMine(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = pathMineQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.paths.listMine(req.knowHubUserId!, parsed.data, req.locale);
    return pathMineResponseSchema.parse(page);
  }

  @Public()
  @Get(':slug')
  async bySlug(
    @Req() req: Request,
    @Param('slug') slug: string,
    @Query('locale') localeRaw: string | undefined,
  ) {
    const requestedLocale = this.resolveRequestedLocale(req, parseOptionalQueryLocale(localeRaw));
    const detail = await this.paths.getBySlug(slug, requestedLocale, req.knowHubUserId);
    return pathDetailResponseSchema.parse(detail);
  }
}
