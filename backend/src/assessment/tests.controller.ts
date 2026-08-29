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

import { ErrorCode, moderationReviewSchema } from '@knowhub/contracts';

import { Audited } from '../audit/decorators/audited.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { ModerationService } from '../moderation/moderation.service';
import { throwAssessmentDomainError } from './assessment-domain.error';
import { zodErrorToValidationFields } from './assessment-validation';
import {
  createTestRequestSchema,
  patchTestRequestSchema,
  replaceTestPoolRequestSchema,
  submitTestRequestSchema,
  testAnalyticsResponseSchema,
  testAuthoringDetailResponseSchema,
  testAuthoringItemSchema,
  testsListQuerySchema,
  testsListResponseSchema,
  type CreateTestRequest,
  type PatchTestRequest,
  type ReplaceTestPoolRequest,
} from './assessment.dto';
import { AssessmentService } from './assessment.service';
import { TestAnalyticsService } from './test-analytics.service';

@Controller('tests')
export class TestsController {
  constructor(
    private readonly assessment: AssessmentService,
    private readonly testAnalytics: TestAnalyticsService,
    private readonly moderation: ModerationService,
  ) {}

  @Auth('teacher')
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: CreateTestRequest) {
    const parsed = createTestRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const item = await this.assessment.createTest(req.knowHubUserId!, parsed.data);
    return testAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Get()
  async list(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsedQuery = testsListQuerySchema.safeParse(queryRaw);
    if (!parsedQuery.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsedQuery.error),
      });
    }
    const page = await this.assessment.listTests(req.knowHubUserId!, parsedQuery.data);
    return testsListResponseSchema.parse(page);
  }

  @Auth('teacher')
  @Patch(':id')
  async patch(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) testId: string,
    @Body() body: PatchTestRequest,
  ) {
    const parsed = patchTestRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const item = await this.assessment.patchTest(req.knowHubUserId!, testId, parsed.data);
    return testAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Put(':id/questions')
  async replacePool(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) testId: string,
    @Body() body: ReplaceTestPoolRequest,
  ) {
    const parsed = replaceTestPoolRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const detail = await this.assessment.replaceTestPool(req.knowHubUserId!, testId, parsed.data);
    return testAuthoringDetailResponseSchema.parse(detail);
  }

  @Auth('teacher')
  @Post(':id/submit')
  @HttpCode(200)
  async submit(@Req() req: Request, @Param('id', ParseUUIDPipe) testId: string) {
    const parsed = submitTestRequestSchema.safeParse({});
    if (!parsed.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const item = await this.assessment.submitTest(req.knowHubUserId!, testId);
    return testAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Get(':id/analytics')
  async analytics(@Req() req: Request, @Param('id', ParseUUIDPipe) testId: string) {
    const result = await this.testAnalytics.getAnalytics(req.knowHubUserId!, testId);
    return testAnalyticsResponseSchema.parse(result);
  }

  /**
   * Alias of `POST /moderation/test/{id}/approve` (owner ruling, 2026-08-29 — "direct
   * publish routes DELEGATE"): same URL, but routes through the moderation decide flow
   * internally so it also writes the `moderation_reviews` row, the `content.approved`
   * notification and (via `@Audited` below) the audit-log entry — not just the
   * `in_review` → `published` transition. Response is the `ModerationReview` shape
   * (docs/05-API.md § Moderation), not `TestAuthoringItem` — see that doc section for
   * why, and re-fetch via `GET /tests` for the updated item.
   */
  @Auth('moderator')
  @Post(':id/publish')
  @HttpCode(200)
  @Audited({
    action: 'moderation.approve',
    targetType: 'moderation_decision',
    targetIdParam: 'id',
  })
  async publish(@Req() req: Request, @Param('id', ParseUUIDPipe) testId: string) {
    const review = await this.moderation.approve(req.knowHubUserId!, 'test', testId);
    return moderationReviewSchema.parse(review);
  }
}
