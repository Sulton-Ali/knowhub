import {
  type ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import {
  DOCUMENTED_ERROR_CODES,
  ErrorCode,
  type ErrorCode as ErrorCodeType,
  apiErrorEnvelopeSchema,
  type ApiErrorEnvelope,
} from '@knowhub/contracts';
import type { Request, Response } from 'express';

import { InvalidCursorError } from './cursor-pagination';
import { API_ERROR_MESSAGES } from './api-error-messages';

const DOCUMENTED_CODE_SET = new Set<string>(DOCUMENTED_ERROR_CODES);

function isDocumentedErrorCode(value: unknown): value is ErrorCodeType {
  return typeof value === 'string' && DOCUMENTED_CODE_SET.has(value);
}

function defaultCodeForStatus(status: number): ErrorCodeType {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return ErrorCode.VALIDATION_FAILED;
    case HttpStatus.UNAUTHORIZED:
      return ErrorCode.UNAUTHENTICATED;
    case HttpStatus.FORBIDDEN:
      return ErrorCode.ACCESS_DENIED;
    case HttpStatus.NOT_FOUND:
      return ErrorCode.NOT_FOUND;
    case HttpStatus.CONFLICT:
      return ErrorCode.SLUG_TAKEN;
    case HttpStatus.GONE:
      return ErrorCode.ATTEMPT_DEADLINE_PASSED;
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return ErrorCode.TEST_NOT_AVAILABLE;
    case HttpStatus.TOO_MANY_REQUESTS:
      return ErrorCode.RATE_LIMITED;
    default:
      return ErrorCode.INTERNAL_ERROR;
  }
}

type ValidationField = { path: string; code: string };

function validationFieldsFromMessages(messages: string[]): ValidationField[] {
  return messages.map((message, index) => ({
    path: String(index),
    code: message,
  }));
}

function extractValidationFields(response: unknown): ValidationField[] | undefined {
  if (!response || typeof response !== 'object') {
    return undefined;
  }
  const record = response as Record<string, unknown>;
  const fields = record['fields'];
  if (Array.isArray(fields)) {
    const parsed: ValidationField[] = [];
    for (const field of fields) {
      if (
        field &&
        typeof field === 'object' &&
        typeof (field as { path?: unknown }).path === 'string' &&
        typeof (field as { code?: unknown }).code === 'string'
      ) {
        parsed.push({
          path: (field as { path: string }).path,
          code: (field as { code: string }).code,
        });
      }
    }
    if (parsed.length > 0) {
      return parsed;
    }
  }
  const message = record['message'];
  if (Array.isArray(message)) {
    const strings = message.filter((m): m is string => typeof m === 'string');
    if (strings.length > 0) {
      return validationFieldsFromMessages(strings);
    }
  }
  if (typeof message === 'string') {
    return [{ path: '_', code: message }];
  }
  return undefined;
}

function resolveHttpException(
  exception: HttpException,
  requestId: string | undefined,
): { status: number; body: ApiErrorEnvelope } {
  const status = exception.getStatus();
  const response = exception.getResponse();
  let code = defaultCodeForStatus(status);
  let message = API_ERROR_MESSAGES[code];
  let details: Record<string, unknown> | undefined;

  if (typeof response === 'string') {
    message = response;
  } else if (response && typeof response === 'object') {
    const record = response as Record<string, unknown>;
    if (isDocumentedErrorCode(record['code'])) {
      code = record['code'];
      message =
        typeof record['message'] === 'string' ? record['message'] : API_ERROR_MESSAGES[code];
    } else if (typeof record['message'] === 'string') {
      message = record['message'];
    }
    if (record['details'] && typeof record['details'] === 'object') {
      details = record['details'] as Record<string, unknown>;
    }
  }

  if (code === ErrorCode.VALIDATION_FAILED && details === undefined) {
    const fields = extractValidationFields(response);
    if (fields) {
      details = { fields };
    }
  }

  const error: ApiErrorEnvelope['error'] = {
    code,
    message,
    ...(details !== undefined ? { details } : {}),
    ...(requestId !== undefined ? { requestId } : {}),
  };

  return {
    status,
    body: apiErrorEnvelopeSchema.parse({ error }),
  };
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = request.requestId;

    if (requestId) {
      response.setHeader('X-Request-Id', requestId);
    }

    if (exception instanceof HttpException) {
      const { status, body } = resolveHttpException(exception, requestId);
      response.status(status).json(body);
      return;
    }

    if (exception instanceof InvalidCursorError) {
      const body = apiErrorEnvelopeSchema.parse({
        error: {
          code: ErrorCode.VALIDATION_FAILED,
          message: API_ERROR_MESSAGES[ErrorCode.VALIDATION_FAILED],
          details: { fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }] },
          ...(requestId !== undefined ? { requestId } : {}),
        },
      });
      response.status(HttpStatus.BAD_REQUEST).json(body);
      return;
    }

    this.logger.error(
      exception instanceof Error ? exception.message : 'Unknown error',
      exception instanceof Error ? exception.stack : undefined,
    );

    const body = apiErrorEnvelopeSchema.parse({
      error: {
        code: ErrorCode.INTERNAL_ERROR,
        message: API_ERROR_MESSAGES[ErrorCode.INTERNAL_ERROR],
        ...(requestId !== undefined ? { requestId } : {}),
      },
    });
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(body);
  }
}
