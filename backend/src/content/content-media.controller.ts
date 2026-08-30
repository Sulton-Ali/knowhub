import { Body, Controller, Param, ParseUUIDPipe, Put, Req } from '@nestjs/common';
import type { Request } from 'express';

import {
  ErrorCode,
  contentGalleryResponseSchema,
  putContentMediaRequestSchema,
  type PutContentMediaRequest,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwContentDomainError } from './content-domain.error';
import { zodErrorToValidationFields } from './content-validation';
import { ContentMediaService } from './content-media.service';

/** `PUT /content/{id}/media` — docs/05-API.md § Gallery. */
@Controller('content')
export class ContentMediaController {
  constructor(private readonly contentMedia: ContentMediaService) {}

  @Auth('teacher')
  @Put(':id/media')
  async replaceGallery(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contentId: string,
    @Body() body: PutContentMediaRequest,
  ) {
    const parsed = putContentMediaRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const gallery = await this.contentMedia.replaceGallery(
      req.knowHubUserId!,
      contentId,
      parsed.data,
    );
    return contentGalleryResponseSchema.parse({ gallery });
  }
}
