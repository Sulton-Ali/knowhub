import { describe, expect, it } from 'vitest';

import { importRows, validateAndBuildRow, type ImportSheetRow } from './question-bank-import.parse';

function row(
  spreadsheetRow: number,
  overrides: Partial<ImportSheetRow['cells']>,
): ImportSheetRow {
  const cells = {
    type: 'single_choice',
    difficulty: 'medium',
    points: '1',
    locale: 'en',
    prompt: 'Sample prompt',
    explanation: '',
    option_a: 'One',
    option_b: 'Two',
    option_c: '',
    option_d: '',
    correct: 'a',
    short_answer: '',
    match_mode: '',
    ...overrides,
  };
  return { spreadsheetRow, cells };
}

describe('validateAndBuildRow', () => {
  it('maps a valid single_choice row', () => {
    const outcome = validateAndBuildRow(row(2, {}));
    expect(outcome.ok).toBe(true);
    if (outcome.ok && outcome.request.type !== 'short_answer') {
      expect(outcome.request.options.filter((o) => o.isCorrect)).toHaveLength(1);
    }
  });

  it('returns MISSING_TYPE when type is empty', () => {
    const outcome = validateAndBuildRow(row(3, { type: '' }));
    expect(outcome).toEqual({ ok: false, code: 'MISSING_TYPE' });
  });

  it('returns TOO_MANY_CORRECT for single_choice with multiple letters', () => {
    const outcome = validateAndBuildRow(row(4, { correct: 'a,b' }));
    expect(outcome).toEqual({ ok: false, code: 'TOO_MANY_CORRECT' });
  });

  it('returns NO_CORRECT_OPTION when correct is empty', () => {
    const outcome = validateAndBuildRow(row(5, { correct: '' }));
    expect(outcome).toEqual({ ok: false, code: 'NO_CORRECT_OPTION' });
  });

  it('returns INVALID_SHORT_ANSWER when short_answer type lacks key', () => {
    const outcome = validateAndBuildRow(
      row(6, { type: 'short_answer', short_answer: '', correct: '' }),
    );
    expect(outcome).toEqual({ ok: false, code: 'INVALID_SHORT_ANSWER' });
  });

  it('returns MISSING_OPTIONS when true_false has more than two options', () => {
    const outcome = validateAndBuildRow(
      row(7, {
        type: 'true_false',
        option_a: 'Yes',
        option_b: 'No',
        option_c: 'Maybe',
        correct: 'true',
      }),
    );
    expect(outcome).toEqual({ ok: false, code: 'MISSING_OPTIONS' });
  });
});

describe('importRows', () => {
  it('imports valid rows and collects row errors without rolling back successes', async () => {
    const imported: number[] = [];
    const report = await importRows(
      [
        row(2, { prompt: 'Q1' }),
        row(3, { type: '' }),
        row(4, { prompt: 'Q2' }),
      ],
      async () => {
        imported.push(1);
      },
    );
    expect(report).toEqual({
      imported: 2,
      failed: 1,
      errors: [{ row: 3, code: 'MISSING_TYPE' }],
    });
    expect(imported).toHaveLength(2);
  });

  it('records INSERT_FAILED and continues when persistence throws', async () => {
    let call = 0;
    const report = await importRows(
      [row(2, { prompt: 'Q1' }), row(3, { prompt: 'Q2' }), row(4, { prompt: 'Q3' })],
      async () => {
        call += 1;
        if (call === 2) {
          throw new Error('db constraint');
        }
      },
    );
    expect(report).toEqual({
      imported: 2,
      failed: 1,
      errors: [{ row: 3, code: 'INSERT_FAILED' }],
    });
  });
});
