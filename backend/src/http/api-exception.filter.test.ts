import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Module,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ErrorCode, apiErrorEnvelopeSchema } from '@knowhub/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiExceptionFilter } from './api-exception.filter';
import { InvalidCursorError } from './cursor-pagination';
import { API_ERROR_MESSAGES } from './api-error-messages';
import { HttpModule } from './http.module';

@Controller('http-test')
class HttpTestController {
  @Get('not-found')
  notFound() {
    throw new HttpException(
      { code: ErrorCode.NOT_FOUND, message: 'Resource was not found or is not visible.' },
      HttpStatus.NOT_FOUND,
    );
  }

  @Get('validation')
  validation() {
    throw new HttpException(
      {
        message: ['email must be an email'],
        error: 'Bad Request',
        statusCode: 400,
      },
      HttpStatus.BAD_REQUEST,
    );
  }

  @Get('boom')
  boom() {
    throw new Error('secret stack detail');
  }

  @Get('conflict')
  conflict() {
    throw new HttpException('Resource conflict', HttpStatus.CONFLICT);
  }

  @Get('zod-validation')
  zodValidation() {
    throw new HttpException(
      {
        code: ErrorCode.VALIDATION_FAILED,
        fields: [
          { path: 'email', code: 'INVALID_EMAIL' },
          { path: 'dateOfBirth', code: 'MUST_BE_PAST_DATE' },
        ],
      },
      HttpStatus.BAD_REQUEST,
    );
  }

  @Get('bad-cursor')
  badCursor() {
    throw new InvalidCursorError('Cursor is not valid base64url JSON.');
  }

  @Get('domain-invalid-rich-text')
  domainInvalidRichText() {
    const err = new Error('disallowed node at body.content[0]: secret-path') as Error & {
      code: string;
    };
    err.code = ErrorCode.INVALID_RICH_TEXT;
    throw err;
  }

  @Get('domain-invalid-rich-text-details')
  domainInvalidRichTextDetails() {
    const err = new Error('internal rich text detail') as Error & {
      code: string;
      path: string;
      reason: string;
    };
    err.code = ErrorCode.INVALID_RICH_TEXT;
    err.path = 'body.content[0]';
    err.reason = 'disallowed node: image';
    throw err;
  }

  @Get('domain-invalid-video-url')
  domainInvalidVideoUrl() {
    const err = new Error('not youtube') as Error & { code: string };
    err.code = ErrorCode.INVALID_VIDEO_URL;
    throw err;
  }

  @Get('domain-slug-taken')
  domainSlugTaken() {
    const err = new Error('slug conflict') as Error & { code: string };
    err.code = ErrorCode.SLUG_TAKEN;
    throw err;
  }
}

@Module({
  imports: [HttpModule],
  controllers: [HttpTestController],
})
class HttpTestModule {}

describe('ApiExceptionFilter', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [HttpTestModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns the documented error envelope for HttpException', async () => {
    const response = await request(app.getHttpServer())
      .get('/http-test/not-found')
      .set('X-Request-Id', 'req-test-1');

    expect(response.status).toBe(404);
    expect(response.headers['x-request-id']).toBe('req-test-1');
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('NOT_FOUND');
    expect(parsed.error.requestId).toBe('req-test-1');
    expect(parsed.error.message).toMatch(/not found/i);
  });

  it('maps Nest ValidationPipe-style errors to VALIDATION_FAILED without prose field codes', async () => {
    const response = await request(app.getHttpServer()).get('/http-test/validation');

    expect(response.status).toBe(400);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('VALIDATION_FAILED');
    expect(parsed.error.details).toBeUndefined();
  });

  it('includes machine-readable fields when the exception carries them', async () => {
    const response = await request(app.getHttpServer()).get('/http-test/zod-validation');

    expect(response.status).toBe(400);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('VALIDATION_FAILED');
    expect(parsed.error.details?.['fields']).toEqual([
      { path: 'email', code: 'INVALID_EMAIL' },
      { path: 'dateOfBirth', code: 'MUST_BE_PAST_DATE' },
    ]);
  });

  it('does not guess a domain code for 409 without an explicit code', async () => {
    const response = await request(app.getHttpServer()).get('/http-test/conflict');

    expect(response.status).toBe(409);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('INTERNAL_ERROR');
  });

  it('maps InvalidCursorError to VALIDATION_FAILED with INVALID_CURSOR on cursor', async () => {
    const response = await request(app.getHttpServer()).get('/http-test/bad-cursor');

    expect(response.status).toBe(400);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('VALIDATION_FAILED');
    expect(parsed.error.details?.['fields']).toEqual([{ path: 'cursor', code: 'INVALID_CURSOR' }]);
  });

  it('never leaks stack traces for unknown errors', async () => {
    const response = await request(app.getHttpServer()).get('/http-test/boom');

    expect(response.status).toBe(500);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('secret stack detail');
  });

  it('maps domain Error with INVALID_RICH_TEXT to 400 and catalogue message', async () => {
    const response = await request(app.getHttpServer()).get('/http-test/domain-invalid-rich-text');

    expect(response.status).toBe(400);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('INVALID_RICH_TEXT');
    expect(parsed.error.message).toBe(API_ERROR_MESSAGES[ErrorCode.INVALID_RICH_TEXT]);
    expect(JSON.stringify(response.body)).not.toContain('secret-path');
  });

  it('puts path and reason in details for domain INVALID_RICH_TEXT', async () => {
    const response = await request(app.getHttpServer()).get(
      '/http-test/domain-invalid-rich-text-details',
    );

    expect(response.status).toBe(400);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.details).toEqual({
      path: 'body.content[0]',
      reason: 'disallowed node: image',
    });
    expect(JSON.stringify(response.body)).not.toContain('internal rich text detail');
  });

  it('maps domain Error with INVALID_VIDEO_URL to 400', async () => {
    const response = await request(app.getHttpServer()).get('/http-test/domain-invalid-video-url');

    expect(response.status).toBe(400);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('INVALID_VIDEO_URL');
  });

  it('maps domain Error with SLUG_TAKEN to 409', async () => {
    const response = await request(app.getHttpServer()).get('/http-test/domain-slug-taken');

    expect(response.status).toBe(409);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe('SLUG_TAKEN');
  });
});
