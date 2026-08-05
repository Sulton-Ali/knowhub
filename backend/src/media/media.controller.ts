import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwMediaDomainError } from './media-domain.error';
import { zodErrorToValidationFields } from './media-validation';
import { MediaService } from './media.service';
import { uploadIntentRequestSchema, type UploadIntentRequest } from './media.dto';

@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Auth()
  @Post('upload-intent')
  @HttpCode(201)
  createUploadIntent(
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: UploadIntentRequest,
  ) {
    const parsedBody = uploadIntentRequestSchema.safeParse(body);
    if (!parsedBody.success) {
      throwMediaDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsedBody.error),
      });
    }
    return this.media.createUploadIntent(req.knowHubUserId!, idempotencyKey, parsedBody.data);
  }

  @Auth()
  @Post(':id/complete')
  @HttpCode(204)
  completeUpload(@Req() req: Request, @Param('id', ParseUUIDPipe) mediaId: string) {
    return this.media.completeUpload(req.knowHubUserId!, mediaId);
  }

  @Auth()
  @Get(':id')
  getAsset(@Req() req: Request, @Param('id', ParseUUIDPipe) mediaId: string) {
    return this.media.getAsset(req.knowHubUserId!, mediaId);
  }
}
