import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

import type { LocaleCode } from '@knowhub/contracts';

import { Public } from '../auth/decorators/public.decorator';
import { teacherPublicProfileSchema, teachersPublicListResponseSchema } from './content.dto';
import { ContentPublicService } from './content-public.service';

@Public()
@Controller('teachers')
export class TeachersPublicController {
  constructor(private readonly publicContent: ContentPublicService) {}

  @Get()
  async list(@Query('limit') limitRaw: string | undefined) {
    const limit =
      limitRaw !== undefined && limitRaw.trim().length > 0
        ? Number.parseInt(limitRaw, 10)
        : undefined;
    const data = await this.publicContent.listTeachers(limit);
    return teachersPublicListResponseSchema.parse({ data });
  }

  @Get(':id')
  async byId(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) teacherId: string,
    @Query('locale') localeRaw: string | undefined,
    @Query('limit') limitRaw: string | undefined,
  ) {
    const requestedLocale =
      localeRaw !== undefined && localeRaw.length > 0 ? (localeRaw as LocaleCode) : req.locale;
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
