import { QUESTION_IMPORT_TEMPLATE_COLUMNS } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { validateAndBuildRow } from './question-bank-import.parse';
import { loadImportRowsFromCsvBuffer } from './question-bank-import.service';

describe('loadImportRowsFromCsvBuffer', () => {
  it('maps columns when a quoted field contains an embedded newline', async () => {
    const header = QUESTION_IMPORT_TEMPLATE_COLUMNS.join(',');
    const dataRow = [
      'single_choice',
      'easy',
      '1',
      'en',
      '"Line one\nLine two"',
      '',
      'Alpha',
      'Beta',
      '',
      '',
      'a',
      '',
      '',
    ].join(',');
    const csv = `${header}\n${dataRow}\n`;

    const rows = await loadImportRowsFromCsvBuffer(Buffer.from(csv, 'utf8'));

    expect(rows).toHaveLength(1);
    expect(rows[0]!.cells.prompt).toBe('Line one\nLine two');
    expect(rows[0]!.cells.option_a).toBe('Alpha');
    expect(rows[0]!.cells.correct).toBe('a');

    const outcome = validateAndBuildRow(rows[0]!);
    expect(outcome.ok).toBe(true);
    if (outcome.ok && outcome.request.type !== 'short_answer') {
      const correct = outcome.request.options.find((option) => option.isCorrect);
      expect(correct?.translations[0]?.text).toBe('Alpha');
    }
  });
});
