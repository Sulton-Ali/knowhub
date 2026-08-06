import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  createQuestionBankRequestSchema,
  createQuestionRequestSchema,
  createTestRequestSchema,
  patchQuestionRequestSchema,
  patchTestRequestSchema,
  questionBankSchema,
  replaceTestPoolRequestSchema,
  type CreateQuestionBankRequest,
  type CreateQuestionRequest,
  type CreateTestRequest,
  type PatchQuestionRequest,
  type PatchTestRequest,
  type ReplaceTestPoolRequest,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import {
  parseBankQuestionsListResponse,
  parseQuestionAuthoringResponse,
  parseQuestionBankImportReport,
  parseQuestionBanksListResponse,
  parseTestAuthoringDetailResponse,
  parseTestAuthoringItem,
  parseTestsListResponse,
  type BankQuestionsListQuery,
  type QuestionAuthoringResponse,
  type QuestionBankImportReport,
  type QuestionBanksListQuery,
  type TestAuthoringDetailResponse,
  type TestAuthoringItem,
  type TestsListQuery,
} from './assessment-authoring.schemas';

const AUTH_HTTP = { withCredentials: true } as const;

@Injectable({ providedIn: 'root' })
export class AssessmentAuthoringApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  listBanks(
    query: QuestionBanksListQuery = {},
  ): Observable<ReturnType<typeof parseQuestionBanksListResponse>> {
    let params = new HttpParams();
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.cursor !== undefined) {
      params = params.set('cursor', query.cursor);
    }
    return this.http
      .get<unknown>(`${this.apiBase}/v1/question-banks`, { ...AUTH_HTTP, params })
      .pipe(map((raw) => parseQuestionBanksListResponse(raw)));
  }

  createBank(body: CreateQuestionBankRequest) {
    const parsed = createQuestionBankRequestSchema.parse(body);
    return this.http
      .post<unknown>(`${this.apiBase}/v1/question-banks`, parsed, AUTH_HTTP)
      .pipe(map((raw) => questionBankSchema.parse(raw)));
  }

  listBankQuestions(bankId: string, query: BankQuestionsListQuery = {}) {
    let params = new HttpParams();
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.cursor !== undefined) {
      params = params.set('cursor', query.cursor);
    }
    const url = `${this.apiBase}/v1/question-banks/${encodeURIComponent(bankId)}/questions`;
    return this.http
      .get<unknown>(url, { ...AUTH_HTTP, params })
      .pipe(map((raw) => parseBankQuestionsListResponse(raw)));
  }

  createQuestion(
    bankId: string,
    body: CreateQuestionRequest,
  ): Observable<QuestionAuthoringResponse> {
    const parsed = createQuestionRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/question-banks/${encodeURIComponent(bankId)}/questions`;
    return this.http
      .post<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => parseQuestionAuthoringResponse(raw)));
  }

  patchQuestion(
    questionId: string,
    body: PatchQuestionRequest,
  ): Observable<QuestionAuthoringResponse> {
    const parsed = patchQuestionRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/questions/${encodeURIComponent(questionId)}`;
    return this.http
      .patch<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => parseQuestionAuthoringResponse(raw)));
  }

  downloadImportTemplate(bankId: string): Observable<Blob> {
    const url = `${this.apiBase}/v1/question-banks/${encodeURIComponent(bankId)}/import/template`;
    return this.http.get(url, { ...AUTH_HTTP, responseType: 'blob' });
  }

  importQuestions(bankId: string, file: File): Observable<QuestionBankImportReport> {
    const form = new FormData();
    form.append('file', file, file.name);
    const url = `${this.apiBase}/v1/question-banks/${encodeURIComponent(bankId)}/import`;
    return this.http
      .post<unknown>(url, form, AUTH_HTTP)
      .pipe(map((raw) => parseQuestionBankImportReport(raw)));
  }

  listTests(query: TestsListQuery = {}) {
    let params = new HttpParams();
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.cursor !== undefined) {
      params = params.set('cursor', query.cursor);
    }
    return this.http
      .get<unknown>(`${this.apiBase}/v1/tests`, { ...AUTH_HTTP, params })
      .pipe(map((raw) => parseTestsListResponse(raw)));
  }

  createTest(body: CreateTestRequest): Observable<TestAuthoringItem> {
    const parsed = createTestRequestSchema.parse(body);
    return this.http
      .post<unknown>(`${this.apiBase}/v1/tests`, parsed, AUTH_HTTP)
      .pipe(map((raw) => parseTestAuthoringItem(raw)));
  }

  patchTest(testId: string, body: PatchTestRequest): Observable<TestAuthoringItem> {
    const parsed = patchTestRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/tests/${encodeURIComponent(testId)}`;
    return this.http
      .patch<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => parseTestAuthoringItem(raw)));
  }

  replaceTestPool(
    testId: string,
    body: ReplaceTestPoolRequest,
  ): Observable<TestAuthoringDetailResponse> {
    const parsed = replaceTestPoolRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/tests/${encodeURIComponent(testId)}/questions`;
    return this.http
      .put<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => parseTestAuthoringDetailResponse(raw)));
  }

  submitTest(testId: string): Observable<TestAuthoringItem> {
    const url = `${this.apiBase}/v1/tests/${encodeURIComponent(testId)}/submit`;
    return this.http
      .post<unknown>(url, {}, AUTH_HTTP)
      .pipe(map((raw) => parseTestAuthoringItem(raw)));
  }
}
