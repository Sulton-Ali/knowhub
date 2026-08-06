import {
  bankQuestionsListResponseSchema,
  questionAuthoringResponseSchema,
  questionBankImportReportSchema,
  questionBanksListResponseSchema,
  testAuthoringDetailResponseSchema,
  testAuthoringItemSchema,
  testsListResponseSchema,
  type BankQuestionsListQuery,
  type BankQuestionsListResponse,
  type QuestionAuthoringResponse,
  type QuestionBankImportReport,
  type QuestionBanksListQuery,
  type QuestionBanksListResponse,
  type TestAuthoringDetailResponse,
  type TestAuthoringItem,
  type TestsListQuery,
  type TestsListResponse,
} from '@knowhub/contracts';

export type {
  BankQuestionsListQuery,
  BankQuestionsListResponse,
  QuestionAuthoringResponse,
  QuestionBankImportReport,
  QuestionBanksListQuery,
  QuestionBanksListResponse,
  TestAuthoringDetailResponse,
  TestAuthoringItem,
  TestsListQuery,
  TestsListResponse,
};

export function parseQuestionBanksListResponse(raw: unknown): QuestionBanksListResponse {
  return questionBanksListResponseSchema.parse(raw);
}

export function parseBankQuestionsListResponse(raw: unknown): BankQuestionsListResponse {
  return bankQuestionsListResponseSchema.parse(raw);
}

export function parseQuestionAuthoringResponse(raw: unknown): QuestionAuthoringResponse {
  return questionAuthoringResponseSchema.parse(raw);
}

export function parseQuestionBankImportReport(raw: unknown): QuestionBankImportReport {
  return questionBankImportReportSchema.parse(raw);
}

export function parseTestsListResponse(raw: unknown): TestsListResponse {
  return testsListResponseSchema.parse(raw);
}

export function parseTestAuthoringItem(raw: unknown): TestAuthoringItem {
  return testAuthoringItemSchema.parse(raw);
}

export function parseTestAuthoringDetailResponse(raw: unknown): TestAuthoringDetailResponse {
  return testAuthoringDetailResponseSchema.parse(raw);
}
