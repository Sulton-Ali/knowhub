import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

import {
  ErrorCode,
  teacherPublicProfileSchema,
  teachersPublicListQuerySchema,
  teachersPublicListResponseSchema,
} from '@knowhub/contracts';

import { Public } from '../auth/decorators/public.decorator';
import { throwContentDomainError } from './content-domain.error';
import { zodErrorToValidationFields } from './content-validation';
import { parseOptionalQueryLocale } from './content-query-locale';
import { ContentPublicService } from './content-public.service';

@Public()
@Controller('teachers')
export class TeachersPublicController {
  constructor(private readonly publicContent: ContentPublicService) {}

  @Get()
  async list(@Query() queryRaw: Record<string, unknown>) {
    const parsed = teachersPublicListQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.publicContent.listTeachers(parsed.data);
    return teachersPublicListResponseSchema.parse(page);
  }

  @Get(':id')
  async byId(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) teacherId: string,
    @Query('locale') localeRaw: string | undefined,
    @Query('limit') limitRaw: string | undefined,
  ) {
    const requestedLocale = parseOptionalQueryLocale(localeRaw) ?? req.locale;
    const limit =
      limitRaw !== undefined && limitRaw.trim().length > 0
        ? Number.parseInt(limitRaw, 10)
        : undefined;
    const profile = await this.publicContent.getTeacherProfile(
      teacherId,
      requestedLocale,
      req.knowHubUserId,
      limit,
    );
    return teacherPublicProfileSchema.parse(profile);
  }
}
