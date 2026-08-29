import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Redirect,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import {
  certificateSchema,
  ErrorCode,
  manualIssueCertificateRequestSchema,
  meCertificatesQuerySchema,
  meCertificatesResponseSchema,
  revokeCertificateRequestSchema,
  verifyCertificateResponseSchema,
  type ManualIssueCertificateRequest,
  type RevokeCertificateRequest,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Audited } from '../audit/decorators/audited.decorator';
import { ThrottleCertificateVerify } from '../rate-limit/rate-limit.decorators';
import { throwCertificatesDomainError } from './certificates-domain.error';
import { zodErrorToValidationFields } from './certificates-validation';
import { CertificatesService } from './certificates.service';

@Controller('certificates')
export class CertificatesController {
  constructor(private readonly certificates: CertificatesService) {}

  @Auth('teacher')
  @Audited({ action: 'certificate.issue', targetType: 'certificate' })
  @Post()
  @HttpCode(201)
  async manualIssue(
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: ManualIssueCertificateRequest,
  ) {
    const parsed = manualIssueCertificateRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwCertificatesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const certificate = await this.certificates.manualIssue(
      req.knowHubUserId!,
      idempotencyKey,
      parsed.data,
    );
    return certificateSchema.parse(certificate);
  }

  @Auth()
  @Audited({ action: 'certificate.revoke', targetType: 'certificate', targetIdParam: 'id' })
  @Post(':id/revoke')
  @HttpCode(200)
  async revoke(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) certificateId: string,
    @Body() body: RevokeCertificateRequest,
  ) {
    const parsed = revokeCertificateRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwCertificatesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const certificate = await this.certificates.revoke(
      req.knowHubUserId!,
      certificateId,
      parsed.data.reason,
    );
    return certificateSchema.parse(certificate);
  }

  @Public()
  @Get('verify/:code')
  @ThrottleCertificateVerify()
  async verify(@Param('code') code: string) {
    const result = await this.certificates.verify(code);
    return verifyCertificateResponseSchema.parse(result);
  }

  @Auth()
  @Get(':id/download')
  @Redirect()
  async download(@Req() req: Request, @Param('id', ParseUUIDPipe) certificateId: string) {
    const url = await this.certificates.download(req.knowHubUserId!, certificateId);
    return { url, statusCode: 302 };
  }
}

/** Separate controller: `/me/certificates` is not under the `certificates` path prefix. */
@Controller('me/certificates')
export class MeCertificatesController {
  constructor(private readonly certificates: CertificatesService) {}

  @Auth()
  @Get()
  async listMine(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = meCertificatesQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwCertificatesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.certificates.listMine(req.knowHubUserId!, parsed.data);
    return meCertificatesResponseSchema.parse(page);
  }
}
