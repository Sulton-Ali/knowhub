import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';

import { ErrorCode, QUESTION_IMPORT_TEMPLATE_COLUMNS } from '@knowhub/contracts';
import type { QuestionBankImportReport } from '@knowhub/contracts';

import { assertBankOwner, throwAssessmentDomainError } from './assessment-domain.error';
import { AssessmentRepository } from './assessment.repository';
import {
  buildRowFromValues,
  importRows,
  mapHeaderRow,
  type ImportSheetRow,
} from './question-bank-import.parse';

const TEMPLATE_FILENAME = 'question-import-template.xlsx';
const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const TEMPLATE_EXAMPLE_ROWS: Record<(typeof QUESTION_IMPORT_TEMPLATE_COLUMNS)[number], string>[] =
  [
    {
      type: 'single_choice',
      difficulty: 'easy',
      points: '1',
      locale: 'en',
      prompt: 'What is 2 + 2?',
      explanation: 'Basic arithmetic',
      option_a: '3',
      option_b: '4',
      option_c: '5',
      option_d: '',
      correct: 'b',
      short_answer: '',
      match_mode: '',
    },
    {
      type: 'true_false',
      difficulty: 'medium',
      points: '2',
      locale: 'uz',
      prompt: 'Yer yumaloq',
      explanation: '',
      option_a: 'Ha',
      option_b: "Yo'q",
      option_c: '',
      option_d: '',
      correct: 'true',
      short_answer: '',
      match_mode: '',
    },
    {
      type: 'short_answer',
      difficulty: 'hard',
      points: '3',
      locale: 'ru',
      prompt: 'Столица Узбекистана',
      explanation: '',
      option_a: '',
      option_b: '',
      option_c: '',
      option_d: '',
      correct: '',
      short_answer: 'Tashkent',
      match_mode: 'contains',
    },
  ];

function assertUploadFile(file: UploadedImportFile | undefined): UploadedImportFile {
  if (file === undefined) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'file', code: 'MISSING' }],
    });
  }
  const name = file.originalname.toLowerCase();
  const isXlsx = name.endsWith('.xlsx') || file.mimetype === XLSX_MIME;
  const isCsv = name.endsWith('.csv') || file.mimetype === 'text/csv';
  if (!isXlsx && !isCsv) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'file', code: 'INVALID_FORMAT' }],
    });
  }
  return file;
}

type UploadedImportFile = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
};

@Injectable()
export class QuestionBankImportService {
  constructor(private readonly repository: AssessmentRepository) {}

  async buildTemplateXlsx(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Questions');
    sheet.addRow([...QUESTION_IMPORT_TEMPLATE_COLUMNS]);
    for (const example of TEMPLATE_EXAMPLE_ROWS) {
      sheet.addRow(QUESTION_IMPORT_TEMPLATE_COLUMNS.map((col) => example[col]));
    }
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  templateContentDisposition(): { filename: string; mimeType: string } {
    return { filename: TEMPLATE_FILENAME, mimeType: XLSX_MIME };
  }

  async importQuestions(
    userId: string,
    bankId: string,
    file: UploadedImportFile | undefined,
  ): Promise<QuestionBankImportReport> {
    const upload = assertUploadFile(file);
    const bank = await this.repository.findBankById(bankId);
    if (bank === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    assertBankOwner(bank.ownerId, userId);

    const rows = await this.parseUpload(upload);
    if (rows.length === 0) {
      return { imported: 0, failed: 0, errors: [] };
    }

    return importRows(rows, async (request) => {
      await this.repository.insertQuestionWithNested(
        {
          bankId,
          authorId: userId,
          type: request.type,
          difficulty: request.difficulty,
          points: request.points,
        },
        request.translations.map((tr) => ({
          locale: tr.locale,
          prompt: tr.prompt,
          explanation: tr.explanation ?? null,
        })),
        request.type === 'short_answer'
          ? undefined
          : request.options.map((opt) => ({
              sortOrder: opt.sortOrder,
              isCorrect: opt.isCorrect,
              translations: opt.translations.map((tr) => ({
                locale: tr.locale,
                text: tr.text,
              })),
            })),
        request.type === 'short_answer'
          ? request.shortAnswerKeys.map((entry) => ({
              matchMode: entry.matchMode,
              key: entry.key,
            }))
          : undefined,
      );
    });
  }

  private async parseUpload(file: UploadedImportFile): Promise<ImportSheetRow[]> {
    const name = file.originalname.toLowerCase();
    if (name.endsWith('.csv')) {
      return this.parseCsv(file.buffer);
    }
    return this.parseXlsx(file.buffer);
  }

  private async parseXlsx(buffer: Buffer): Promise<ImportSheetRow[]> {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    } catch {
      throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'file', code: 'INVALID_FORMAT' }],
      });
    }
    const sheet = workbook.worksheets[0];
    if (sheet === undefined) {
      return [];
    }
    const headerRow = sheet.getRow(1);
    const headerValues: string[] = [];
    headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      headerValues[colNumber - 1] = cell.text ?? '';
    });
    const headerMapping = mapHeaderRow(headerValues);
    const rows: ImportSheetRow[] = [];
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) {
        return;
      }
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        values[colNumber - 1] = cell.text ?? '';
      });
      const built = buildRowFromValues(rowNumber, values, headerMapping);
      if (built !== undefined) {
        rows.push(built);
      }
    });
    return rows;
  }

  private parseCsv(buffer: Buffer): ImportSheetRow[] {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const lines = splitCsvLines(text);
    if (lines.length === 0) {
      return [];
    }
    const headerFields = parseCsvRecord(lines[0] ?? '');
    const headerMapping = mapHeaderRow(headerFields);
    const rows: ImportSheetRow[] = [];
    for (let i = 1; i < lines.length; i++) {
      const fields = parseCsvRecord(lines[i] ?? '');
      const built = buildRowFromValues(i + 1, fields, headerMapping);
      if (built !== undefined) {
        rows.push(built);
      }
    }
    return rows;
  }
}

function splitCsvLines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim().length > 0);
}

function parseCsvRecord(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === ',' && !inQuotes) {
      fields.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  fields.push(current);
  return fields.map((field) => field.trim());
}
