import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type CreateQuestionBankRequest,
  type CreateQuestionRequest,
  type PatchQuestionRequest,
  type QuestionAuthoringListItem,
  type QuestionAuthoringResponse,
  type QuestionBank,
  type QuestionType,
} from '@knowhub/contracts';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import {
  assertBankOwner,
  throwAssessmentDomainError,
} from './assessment-domain.error';
import type {
  BankQuestionsListQuery,
  QuestionBanksListQuery,
} from './assessment.dto';
import {
  AssessmentRepository,
  type QuestionBankRow,
  type QuestionOptionRow,
  type QuestionOptionTranslationRow,
  type QuestionRow,
  type QuestionTranslationRow,
  type ShortAnswerKeyRow,
} from './assessment.repository';

function toIso(value: Date): string {
  return value.toISOString();
}

function decodeListCursor(
  cursor: string | undefined,
  fieldName: 'cursor',
): { createdAt: Date; id: string } | undefined {
  if (cursor === undefined || cursor.trim().length === 0) {
    return undefined;
  }
  let payload: Record<string, unknown>;
  try {
    payload = decodeCursor(cursor);
  } catch {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: fieldName, code: 'INVALID_CURSOR' }],
    });
  }
  const createdAtRaw = payload['createdAt'];
  const idRaw = payload['id'];
  if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: fieldName, code: 'INVALID_CURSOR' }],
    });
  }
  const createdAt = new Date(createdAtRaw);
  if (Number.isNaN(createdAt.getTime())) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: fieldName, code: 'INVALID_CURSOR' }],
    });
  }
  return { createdAt, id: idRaw };
}

function mapBankRow(row: QuestionBankRow): QuestionBank {
  return {
    id: row.id,
    ownerId: row.ownerId,
    categoryId: row.categoryId,
    name: row.name,
    createdAt: toIso(row.createdAt),
  };
}

function groupByQuestionId<T extends { questionId: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.questionId) ?? [];
    list.push(row);
    map.set(row.questionId, list);
  }
  return map;
}

function groupOptionTranslationsByOptionId(
  rows: QuestionOptionTranslationRow[],
): Map<string, QuestionOptionTranslationRow[]> {
  const map = new Map<string, QuestionOptionTranslationRow[]>();
  for (const row of rows) {
    const list = map.get(row.optionId) ?? [];
    list.push(row);
    map.set(row.optionId, list);
  }
  return map;
}

function validateChoiceOptionCount(type: QuestionType, options: unknown[]): void {
  if (type === 'true_false') {
    if (options.length !== 2) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'options', code: 'INVALID_OPTION_COUNT' }],
      });
    }
    return;
  }
  if (type === 'single_choice' || type === 'multi_choice') {
    if (options.length < 2) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'options', code: 'INVALID_OPTION_COUNT' }],
      });
    }
  }
}

function validateChoiceRules(type: QuestionType, options: { isCorrect: boolean }[]): void {
  validateChoiceOptionCount(type, options);
  const correctCount = options.filter((opt) => opt.isCorrect).length;
  if (type === 'single_choice' && correctCount !== 1) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'options', code: 'INVALID_CORRECT_COUNT' }],
    });
  }
  if (type === 'multi_choice' && correctCount < 1) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'options', code: 'NO_CORRECT_OPTION' }],
    });
  }
  if (type === 'true_false') {
    if (correctCount !== 1) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'options', code: 'INVALID_CORRECT_COUNT' }],
      });
    }
  }
}

@Injectable()
export class AssessmentService {
  constructor(private readonly repository: AssessmentRepository) {}

  private async loadOwnedBank(bankId: string, userId: string): Promise<QuestionBankRow> {
    const bank = await this.repository.findBankById(bankId);
    if (bank === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    assertBankOwner(bank.ownerId, userId);
    return bank;
  }

  private async loadOwnedQuestion(questionId: string, userId: string): Promise<QuestionRow> {
    const question = await this.repository.findQuestionById(questionId);
    if (question === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    const bank = await this.repository.findBankById(question.bankId);
    if (bank === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    assertBankOwner(bank.ownerId, userId);
    return question;
  }

  async createBank(ownerId: string, body: CreateQuestionBankRequest): Promise<QuestionBank> {
    const row = await this.repository.insertBank({
      ownerId,
      categoryId: body.categoryId,
      name: body.name,
    });
    return mapBankRow(row);
  }

  async listBanks(
    ownerId: string,
    query: QuestionBanksListQuery,
  ): Promise<CursorPageResult<QuestionBank>> {
    const limit = clampCursorLimit(query.limit);
    const after = decodeListCursor(query.cursor, 'cursor');

    const rows = await this.repository.listBanksPaginated({
      ownerId,
      limit: limit + 1,
      after,
    });

    return buildCursorPage({
      items: rows.map(mapBankRow),
      limit,
      toCursorPayload: (item) => ({ createdAt: item.createdAt, id: item.id }),
    });
  }

  async createQuestion(
    userId: string,
    bankId: string,
    body: CreateQuestionRequest,
  ): Promise<QuestionAuthoringResponse> {
    await this.loadOwnedBank(bankId, userId);

    if (body.type === 'short_answer') {
      if (body.shortAnswerKeys.length < 1) {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'shortAnswerKeys', code: 'INVALID_SHORT_ANSWER' }],
        });
      }
    } else {
      validateChoiceRules(body.type, body.options);
    }

    const row = await this.repository.insertQuestionWithNested(
      {
        bankId,
        authorId: userId,
        type: body.type,
        difficulty: body.difficulty,
        points: body.points,
      },
      body.translations.map((tr) => ({
        locale: tr.locale,
        prompt: tr.prompt,
        explanation: tr.explanation ?? null,
      })),
      body.type === 'short_answer'
        ? undefined
        : body.options.map((opt) => ({
            sortOrder: opt.sortOrder,
            isCorrect: opt.isCorrect,
            translations: opt.translations.map((tr) => ({
              locale: tr.locale,
              text: tr.text,
            })),
          })),
      body.type === 'short_answer'
        ? body.shortAnswerKeys.map((entry) => ({
            matchMode: entry.matchMode,
            key: entry.key,
          }))
        : undefined,
    );

    return this.buildAuthoringResponse(row, body);
  }

  async listBankQuestions(
    userId: string,
    bankId: string,
    query: BankQuestionsListQuery,
  ): Promise<CursorPageResult<QuestionAuthoringListItem>> {
    await this.loadOwnedBank(bankId, userId);
    const limit = clampCursorLimit(query.limit);
    const after = decodeListCursor(query.cursor, 'cursor');

    const rows = await this.repository.listQuestionsByBankPaginated({
      bankId,
      limit: limit + 1,
      after,
    });

    const questionIds = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForQuestionIds(questionIds);
    const translationsByQuestion = groupByQuestionId(translationRows);

    const items = rows.map((row) =>
      this.mapListItem(row, translationsByQuestion.get(row.id) ?? []),
    );

    return buildCursorPage({
      items,
      limit,
      toCursorPayload: (item) => ({ createdAt: item.createdAt, id: item.id }),
    });
  }

  async patchQuestion(
    userId: string,
    questionId: string,
    body: PatchQuestionRequest,
  ): Promise<QuestionAuthoringResponse> {
    const existing = await this.loadOwnedQuestion(questionId, userId);

    let replacedShortAnswerKeys: ShortAnswerKeyRow[] | undefined;

    if (body.options !== undefined && body.shortAnswerKeys !== undefined) {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'options', code: 'CONFLICTING_PATCH_FIELDS' }],
      });
    }

    if (body.options !== undefined) {
      if (existing.type === 'short_answer') {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'options', code: 'INVALID_FOR_TYPE' }],
        });
      }
      validateChoiceRules(existing.type, body.options);
      await this.repository.replaceQuestionOptions(
        questionId,
        body.options.map((opt) => ({
          sortOrder: opt.sortOrder,
          isCorrect: opt.isCorrect,
          translations: opt.translations.map((tr) => ({
            locale: tr.locale,
            text: tr.text,
          })),
        })),
      );
    }

    if (body.shortAnswerKeys !== undefined) {
      if (existing.type !== 'short_answer') {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'shortAnswerKeys', code: 'INVALID_FOR_TYPE' }],
        });
      }
      if (body.shortAnswerKeys.length < 1) {
        throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'shortAnswerKeys', code: 'INVALID_SHORT_ANSWER' }],
        });
      }
      replacedShortAnswerKeys = await this.repository.replaceShortAnswerKeys(
        questionId,
        body.shortAnswerKeys.map((entry) => ({
          matchMode: entry.matchMode,
          key: entry.key,
        })),
      );
    }

    if (
      body.difficulty !== undefined ||
      body.points !== undefined ||
      body.isActive !== undefined
    ) {
      await this.repository.updateQuestionFields(questionId, {
        difficulty: body.difficulty,
        points: body.points,
        isActive: body.isActive,
      });
    }

    if (body.translations !== undefined && body.translations.length > 0) {
      await this.repository.upsertQuestionTranslationPatches(questionId, body.translations);
    }

    const refreshed = await this.repository.findQuestionById(questionId);
    if (refreshed === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    const response = await this.loadAuthoringResponse(refreshed);
    if (body.shortAnswerKeys !== undefined) {
      return this.echoShortAnswerKeys(response, body.shortAnswerKeys, replacedShortAnswerKeys);
    }
    return response;
  }

  async deleteQuestion(userId: string, questionId: string): Promise<void> {
    await this.loadOwnedQuestion(questionId, userId);
    await this.repository.deleteQuestion(questionId);
  }

  private mapListItem(
    row: QuestionRow,
    translations: QuestionTranslationRow[],
  ): QuestionAuthoringListItem {
    return {
      id: row.id,
      bankId: row.bankId,
      authorId: row.authorId,
      type: row.type,
      difficulty: row.difficulty,
      points: row.points,
      isActive: row.isActive,
      timesAnswered: row.timesAnswered,
      timesCorrect: row.timesCorrect,
      createdAt: toIso(row.createdAt),
      translations: translations.map((tr) => ({
        locale: tr.locale,
        prompt: tr.prompt,
        explanation: tr.explanation,
      })),
    };
  }

  private async loadAuthoringResponse(row: QuestionRow): Promise<QuestionAuthoringResponse> {
    const translationRows = await this.repository.listAuthoringTranslationsForQuestionIds([
      row.id,
    ]);
    const optionRows = await this.repository.listOptionsForQuestionIds([row.id]);
    const optionIds = optionRows.map((opt) => opt.id);
    const optionTranslationRows =
      await this.repository.listOptionTranslationsForOptionIds(optionIds);
    const keyRows = await this.repository.listShortAnswerKeysForQuestionIds([row.id]);

    return this.mapAuthoringResponse(
      row,
      translationRows,
      optionRows,
      optionTranslationRows,
      keyRows,
    );
  }

  private mapAuthoringResponse(
    row: QuestionRow,
    translations: QuestionTranslationRow[],
    options: QuestionOptionRow[],
    optionTranslations: QuestionOptionTranslationRow[],
    keys: ShortAnswerKeyRow[],
  ): QuestionAuthoringResponse {
    const optionTranslationsByOption = groupOptionTranslationsByOptionId(optionTranslations);

    return {
      id: row.id,
      bankId: row.bankId,
      authorId: row.authorId,
      type: row.type,
      difficulty: row.difficulty,
      points: row.points,
      isActive: row.isActive,
      timesAnswered: row.timesAnswered,
      timesCorrect: row.timesCorrect,
      createdAt: toIso(row.createdAt),
      translations: translations.map((tr) => ({
        locale: tr.locale,
        prompt: tr.prompt,
        explanation: tr.explanation,
      })),
      options: options
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((opt) => ({
          id: opt.id,
          sortOrder: opt.sortOrder,
          isCorrect: opt.isCorrect,
          translations: (optionTranslationsByOption.get(opt.id) ?? []).map((tr) => ({
            locale: tr.locale,
            text: tr.text,
          })),
        })),
      shortAnswerKeys: keys.map((entry) => ({
        id: entry.id,
        matchMode: entry.matchMode as QuestionAuthoringResponse['shortAnswerKeys'][number]['matchMode'],
        key: '',
      })),
    };
  }

  private async buildAuthoringResponse(
    row: QuestionRow,
    createBody: CreateQuestionRequest,
  ): Promise<QuestionAuthoringResponse> {
    const loaded = await this.loadAuthoringResponse(row);
    if (createBody.type === 'short_answer') {
      return this.echoShortAnswerKeys(loaded, createBody.shortAnswerKeys);
    }
    return loaded;
  }

  private echoShortAnswerKeys(
    response: QuestionAuthoringResponse,
    submitted: { matchMode: string; key: string }[],
    insertedInOrder?: ShortAnswerKeyRow[],
  ): QuestionAuthoringResponse {
    const idSource =
      insertedInOrder !== undefined
        ? insertedInOrder
        : response.shortAnswerKeys;
    return {
      ...response,
      shortAnswerKeys: submitted.map((entry, index) => ({
        id: idSource[index]?.id ?? response.shortAnswerKeys[index]?.id ?? '',
        matchMode:
          entry.matchMode as QuestionAuthoringResponse['shortAnswerKeys'][number]['matchMode'],
        key: entry.key,
      })),
    };
  }
}
