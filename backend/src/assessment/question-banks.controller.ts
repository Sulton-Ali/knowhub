import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';

import { ErrorCode } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwAssessmentDomainError } from './assessment-domain.error';
import { zodErrorToValidationFields } from './assessment-validation';
import {
  createQuestionBankRequestSchema,
  createQuestionRequestSchema,
  questionAuthoringResponseSchema,
  questionBankSchema,
  questionBanksListQuerySchema,
  questionBanksListResponseSchema,
  bankQuestionsListQuerySchema,
  bankQuestionsListResponseSchema,
  questionBankImportReportSchema,
  type CreateQuestionBankRequest,
  type CreateQuestionRequest,
} from './assessment.dto';
import { AssessmentService } from './assessment.service';
import { QuestionBankImportService } from './question-bank-import.service';

@Controller('question-banks')
export class QuestionBanksController {
  constructor(
    private readonly assessment: AssessmentService,
    private readonly questionImport: QuestionBankImportService,
  ) {}

  @Auth('teacher')
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: CreateQuestionBankRequest) {
    const parsed = createQuestionBankRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const bank = await this.assessment.createBank(req.knowHubUserId!, parsed.data);
    return questionBankSchema.parse(bank);
  }

  @Auth('teacher')
  @Get()
  async list(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsedQuery = questionBanksListQuerySchema.safeParse(queryRaw);
    if (!parsedQuery.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsedQuery.error),
      });
    }
    const page = await this.assessment.listBanks(req.knowHubUserId!, parsedQuery.data);
    return questionBanksListResponseSchema.parse(page);
  }

  @Auth('teacher')
  @Post(':id/questions')
  @HttpCode(201)
  async createQuestion(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) bankId: string,
    @Body() body: CreateQuestionRequest,
  ) {
    const parsed = createQuestionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const question = await this.assessment.createQuestion(
      req.knowHubUserId!,
      bankId,
      parsed.data,
    );
    return questionAuthoringResponseSchema.parse(question);
  }

  @Auth('teacher')
  @Get(':id/questions')
  async listQuestions(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) bankId: string,
    @Query() queryRaw: Record<string, unknown>,
  ) {
    const parsedQuery = bankQuestionsListQuerySchema.safeParse(queryRaw);
    if (!parsedQuery.success) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsedQuery.error),
      });
    }
    const page = await this.assessment.listBankQuestions(
      req.knowHubUserId!,
      bankId,
      parsedQuery.data,
    );
    return bankQuestionsListResponseSchema.parse(page);
  }

  @Auth('teacher')
  @Get(':id/import/template')
  async importTemplate(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) bankId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.assessment.ensureBankOwner(req.knowHubUserId!, bankId);
    const buffer = await this.questionImport.buildTemplateXlsx();
    const { filename, mimeType } = this.questionImport.templateContentDisposition();
    res.set({
      'Content-Type': mimeType,
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  @Auth('teacher')
  @Post(':id/import')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file'))
  async importQuestions(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) bankId: string,
    @UploadedFile()
    file:
      | { buffer: Buffer; originalname: string; mimetype: string }
      | undefined,
  ) {
    const report = await this.questionImport.importQuestions(
      req.knowHubUserId!,
      bankId,
      file === undefined
        ? undefined
        : {
            buffer: file.buffer,
            originalname: file.originalname,
            mimetype: file.mimetype,
          },
    );
    return questionBankImportReportSchema.parse(report);
  }
}
