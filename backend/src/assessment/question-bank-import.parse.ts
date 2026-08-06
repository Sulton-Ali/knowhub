import {
  createQuestionRequestSchema,
  DIFFICULTIES,
  LOCALE_CODES,
  MATCH_MODES,
  QUESTION_IMPORT_TEMPLATE_COLUMNS,
  QUESTION_TYPES,
  type CreateQuestionRequest,
  type Difficulty,
  type ImportRowError,
  type ImportRowErrorCode,
  type LocaleCode,
  type MatchMode,
  type QuestionBankImportReport,
  type QuestionImportTemplateColumn,
  type QuestionType,
} from '@knowhub/contracts';

export type ParsedImportSheet = {
  rows: ImportSheetRow[];
};

export type ImportSheetRow = {
  spreadsheetRow: number;
  cells: Record<QuestionImportTemplateColumn, string>;
};

const COLUMN_SET = new Set<string>(QUESTION_IMPORT_TEMPLATE_COLUMNS);

function trimCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
}

function rowIsBlank(cells: ImportSheetRow['cells']): boolean {
  return QUESTION_IMPORT_TEMPLATE_COLUMNS.every((col) => cells[col].length === 0);
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase();
}

export function mapHeaderRow(
  values: string[],
): Record<number, (typeof QUESTION_IMPORT_TEMPLATE_COLUMNS)[number]> {
  const mapping: Record<number, (typeof QUESTION_IMPORT_TEMPLATE_COLUMNS)[number]> = {};
  for (let i = 0; i < values.length; i++) {
    const key = normalizeHeader(values[i] ?? '');
    if (COLUMN_SET.has(key)) {
      mapping[i] = key as (typeof QUESTION_IMPORT_TEMPLATE_COLUMNS)[number];
    }
  }
  return mapping;
}

function emptyCells(): Record<QuestionImportTemplateColumn, string> {
  return {
    type: '',
    difficulty: '',
    points: '',
    locale: '',
    prompt: '',
    explanation: '',
    option_a: '',
    option_b: '',
    option_c: '',
    option_d: '',
    correct: '',
    short_answer: '',
    match_mode: '',
  };
}

export function buildRowFromValues(
  spreadsheetRow: number,
  values: string[],
  headerMapping: Record<number, QuestionImportTemplateColumn>,
): ImportSheetRow | undefined {
  const cells = emptyCells();

  for (const [indexStr, column] of Object.entries(headerMapping)) {
    const index = Number(indexStr);
    cells[column] = trimCell(values[index]);
  }

  if (rowIsBlank(cells)) {
    return undefined;
  }

  return { spreadsheetRow, cells };
}

type RowOutcome =
  { ok: true; request: CreateQuestionRequest } | { ok: false; code: ImportRowErrorCode };

function parseLocale(raw: string): LocaleCode | undefined {
  const lower = raw.trim().toLowerCase();
  if ((LOCALE_CODES as readonly string[]).includes(lower)) {
    return lower as LocaleCode;
  }
  return undefined;
}

function parseDifficulty(raw: string): Difficulty | undefined {
  if (raw.length === 0) {
    return 'medium';
  }
  const lower = raw.trim().toLowerCase();
  if ((DIFFICULTIES as readonly string[]).includes(lower)) {
    return lower as Difficulty;
  }
  return undefined;
}

function parsePoints(raw: string): number | undefined {
  if (raw.length === 0) {
    return 1;
  }
  if (!/^\d+$/.test(raw.trim())) {
    return undefined;
  }
  const value = Number.parseInt(raw.trim(), 10);
  if (value < 1) {
    return undefined;
  }
  return value;
}

function parseQuestionType(raw: string): QuestionType | undefined {
  const lower = raw.trim().toLowerCase();
  if ((QUESTION_TYPES as readonly string[]).includes(lower)) {
    return lower as QuestionType;
  }
  return undefined;
}

function parseMatchMode(raw: string): MatchMode | 'invalid' | 'default' {
  if (raw.length === 0) {
    return 'default';
  }
  const lower = raw.trim().toLowerCase();
  if ((MATCH_MODES as readonly string[]).includes(lower)) {
    return lower as MatchMode;
  }
  return 'invalid';
}

const OPTION_COLUMNS = ['option_a', 'option_b', 'option_c', 'option_d'] as const;

function parseCorrectLetters(raw: string): string[] {
  if (raw.length === 0) {
    return [];
  }
  return raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
}

function validateAndBuildRow(row: ImportSheetRow): RowOutcome {
  const { cells } = row;

  if (cells.type.length === 0) {
    return { ok: false, code: 'MISSING_TYPE' };
  }

  const type = parseQuestionType(cells.type);
  if (type === undefined) {
    return { ok: false, code: 'INVALID_TYPE' };
  }

  const locale = parseLocale(cells.locale);
  if (locale === undefined) {
    return { ok: false, code: 'INVALID_LOCALE' };
  }

  if (cells.prompt.length === 0) {
    return { ok: false, code: 'MISSING_PROMPT' };
  }

  const difficulty = parseDifficulty(cells.difficulty);
  if (difficulty === undefined) {
    return { ok: false, code: 'INVALID_DIFFICULTY' };
  }

  const points = parsePoints(cells.points);
  if (points === undefined) {
    return { ok: false, code: 'INVALID_POINTS' };
  }

  const translation = {
    locale,
    prompt: cells.prompt,
    ...(cells.explanation.length > 0 ? { explanation: cells.explanation } : {}),
  };

  if (type === 'short_answer') {
    if (cells.short_answer.length === 0) {
      return { ok: false, code: 'INVALID_SHORT_ANSWER' };
    }
    const matchModeResult = parseMatchMode(cells.match_mode);
    if (matchModeResult === 'invalid') {
      return { ok: false, code: 'INVALID_MATCH_MODE' };
    }
    const matchMode = matchModeResult === 'default' ? 'exact' : matchModeResult;
    return {
      ok: true,
      request: {
        type: 'short_answer',
        difficulty,
        points,
        translations: [translation],
        shortAnswerKeys: [{ matchMode, key: cells.short_answer }],
      },
    };
  }

  const optionTexts: { letter: string; text: string; sortOrder: number }[] = [];
  for (let i = 0; i < OPTION_COLUMNS.length; i++) {
    const col = OPTION_COLUMNS[i]!;
    const text = cells[col];
    if (text.length > 0) {
      optionTexts.push({ letter: String.fromCharCode(97 + i), text, sortOrder: i });
    }
  }

  if (type === 'true_false') {
    if (optionTexts.length !== 2) {
      return { ok: false, code: 'MISSING_OPTIONS' };
    }
    const correctRaw = cells.correct.trim().toLowerCase();
    if (correctRaw !== 'true' && correctRaw !== 'false') {
      return { ok: false, code: 'NO_CORRECT_OPTION' };
    }
    const correctIndex = correctRaw === 'true' ? 0 : 1;
    const options = optionTexts.map((opt, index) => ({
      sortOrder: opt.sortOrder,
      isCorrect: index === correctIndex,
      translations: [{ locale, text: opt.text }],
    }));
    return {
      ok: true,
      request: {
        type: 'true_false',
        difficulty,
        points,
        translations: [translation],
        options,
      },
    };
  }

  if (optionTexts.length < 2) {
    return { ok: false, code: 'MISSING_OPTIONS' };
  }

  const correctLetters = parseCorrectLetters(cells.correct);
  if (correctLetters.length === 0) {
    return { ok: false, code: 'NO_CORRECT_OPTION' };
  }

  if (type === 'single_choice' && correctLetters.length > 1) {
    return { ok: false, code: 'TOO_MANY_CORRECT' };
  }

  const letterSet = new Set(optionTexts.map((opt) => opt.letter));
  const validCorrect = correctLetters.filter((letter) => letterSet.has(letter));
  if (validCorrect.length === 0) {
    return { ok: false, code: 'NO_CORRECT_OPTION' };
  }

  if (type === 'single_choice' && validCorrect.length > 1) {
    return { ok: false, code: 'TOO_MANY_CORRECT' };
  }

  const correctSet = new Set(validCorrect);
  const options = optionTexts.map((opt) => ({
    sortOrder: opt.sortOrder,
    isCorrect: correctSet.has(opt.letter),
    translations: [{ locale, text: opt.text }],
  }));

  if (type === 'multi_choice' && options.every((opt) => !opt.isCorrect)) {
    return { ok: false, code: 'NO_CORRECT_OPTION' };
  }

  if (type === 'single_choice' && options.filter((opt) => opt.isCorrect).length !== 1) {
    return { ok: false, code: 'NO_CORRECT_OPTION' };
  }

  return {
    ok: true,
    request: {
      type,
      difficulty,
      points,
      translations: [translation],
      options,
    } as CreateQuestionRequest,
  };
}

export async function importRows(
  rows: ImportSheetRow[],
  importRow: (request: CreateQuestionRequest) => Promise<void>,
): Promise<QuestionBankImportReport> {
  const errors: ImportRowError[] = [];
  let imported = 0;

  for (const row of rows) {
    const outcome = validateAndBuildRow(row);
    if (!outcome.ok) {
      errors.push({ row: row.spreadsheetRow, code: outcome.code });
      continue;
    }
    const parsed = createQuestionRequestSchema.safeParse(outcome.request);
    if (!parsed.success) {
      errors.push({ row: row.spreadsheetRow, code: 'MISSING_OPTIONS' });
      continue;
    }
    try {
      await importRow(parsed.data);
      imported += 1;
    } catch {
      errors.push({ row: row.spreadsheetRow, code: 'INSERT_FAILED' });
    }
  }

  return {
    imported,
    failed: errors.length,
    errors,
  };
}

export { validateAndBuildRow };
