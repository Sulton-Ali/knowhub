import { describe, expect, it } from 'vitest';

import {
  buildFrozenSnapshotRows,
  type FreezeQuestionInput,
  type OptionCorrectnessSourceRow,
  type ShortAnswerKeySourceRow,
} from './attempt-snapshot-freeze';

/**
 * Row-COUNT integration assertions (`attempts-start.integration.test.ts`) prove the
 * freeze wrote something; they cannot prove it wrote the RIGHT `is_correct`/answer-key
 * values, because a transposed mapping (correctness keyed by index instead of id, or
 * question 1's correctness attached to question 2's options) preserves the row count,
 * the response shape, and every existing assertion — a student would simply be scored 0
 * at submit. These tests pin the EXACT per-option and per-question attribution instead.
 * Every case below was verified by hand to actually fail when the corresponding mapping
 * is transposed (2026-08-09 re-review) — see the PR/report for the failing-then-passing
 * output.
 */
describe('buildFrozenSnapshotRows', () => {
  it('attributes each option to its OWN attemptQuestionId, optionId and correctness — not just the right count', () => {
    const questions: FreezeQuestionInput[] = [
      {
        attemptQuestionId: 'aq-1',
        questionId: 'q-1',
        questionType: 'single_choice',
        options: [
          { optionId: 'opt-1a', sortOrder: 0, text: 'A' },
          { optionId: 'opt-1b', sortOrder: 1, text: 'B' },
        ],
      },
      {
        attemptQuestionId: 'aq-2',
        questionId: 'q-2',
        questionType: 'multi_choice',
        options: [
          { optionId: 'opt-2a', sortOrder: 0, text: 'C' },
          { optionId: 'opt-2b', sortOrder: 1, text: 'D' },
          { optionId: 'opt-2c', sortOrder: 2, text: 'E' },
        ],
      },
    ];

    // Deliberately NOT in question/option order, and deliberately mixed true/false
    // per question — a mapping keyed by array position, or one that hands out the
    // first question's correctness set to the second question, would still produce
    // 5 rows but with at least one entry wrong below.
    const correctness: OptionCorrectnessSourceRow[] = [
      { id: 'opt-2b', isCorrect: true },
      { id: 'opt-1a', isCorrect: true },
      { id: 'opt-2c', isCorrect: true },
      { id: 'opt-1b', isCorrect: false },
      { id: 'opt-2a', isCorrect: false },
    ];

    const { optionRows, answerKeyRows } = buildFrozenSnapshotRows(questions, correctness, []);

    expect(answerKeyRows).toEqual([]);
    expect(optionRows).toHaveLength(5);

    const byOptionId = new Map(optionRows.map((row) => [row.optionId, row]));
    expect(byOptionId.get('opt-1a')).toEqual({
      attemptQuestionId: 'aq-1',
      optionId: 'opt-1a',
      sortOrder: 0,
      text: 'A',
      isCorrect: true,
    });
    expect(byOptionId.get('opt-1b')).toEqual({
      attemptQuestionId: 'aq-1',
      optionId: 'opt-1b',
      sortOrder: 1,
      text: 'B',
      isCorrect: false,
    });
    expect(byOptionId.get('opt-2a')).toEqual({
      attemptQuestionId: 'aq-2',
      optionId: 'opt-2a',
      sortOrder: 0,
      text: 'C',
      isCorrect: false,
    });
    expect(byOptionId.get('opt-2b')).toEqual({
      attemptQuestionId: 'aq-2',
      optionId: 'opt-2b',
      sortOrder: 1,
      text: 'D',
      isCorrect: true,
    });
    expect(byOptionId.get('opt-2c')).toEqual({
      attemptQuestionId: 'aq-2',
      optionId: 'opt-2c',
      sortOrder: 2,
      text: 'E',
      isCorrect: true,
    });
  });

  it('attributes each short_answer key to its OWN attemptQuestionId, including multiple keys on one question', () => {
    const questions: FreezeQuestionInput[] = [
      {
        attemptQuestionId: 'aq-sa1',
        questionId: 'q-sa1',
        questionType: 'short_answer',
        options: [],
      },
      {
        attemptQuestionId: 'aq-sa2',
        questionId: 'q-sa2',
        questionType: 'short_answer',
        options: [],
      },
    ];

    // Not grouped by question in the source array, and question 2 carries TWO keys —
    // a mapping that attributed the first key to every question, or dropped every key
    // past the first per question, would still leave the row count non-obviously wrong.
    const keys: ShortAnswerKeySourceRow[] = [
      { questionId: 'q-sa2', matchMode: 'contains', answerNorm: 'tosh', answerText: 'Toshkent' },
      { questionId: 'q-sa1', matchMode: 'exact', answerNorm: 'parij', answerText: 'Parij' },
      {
        questionId: 'q-sa2',
        matchMode: 'contains',
        answerNorm: 'toshkent shahri',
        answerText: 'Toshkent shahri',
      },
    ];

    const { optionRows, answerKeyRows } = buildFrozenSnapshotRows(questions, [], keys);

    expect(optionRows).toEqual([]);
    expect(answerKeyRows).toHaveLength(3);

    const forQ1 = answerKeyRows.filter((row) => row.attemptQuestionId === 'aq-sa1');
    const forQ2 = answerKeyRows.filter((row) => row.attemptQuestionId === 'aq-sa2');

    expect(forQ1).toEqual([
      { attemptQuestionId: 'aq-sa1', matchMode: 'exact', answerNorm: 'parij', answerText: 'Parij' },
    ]);
    expect(forQ2).toEqual([
      {
        attemptQuestionId: 'aq-sa2',
        matchMode: 'contains',
        answerNorm: 'tosh',
        answerText: 'Toshkent',
      },
      {
        attemptQuestionId: 'aq-sa2',
        matchMode: 'contains',
        answerNorm: 'toshkent shahri',
        answerText: 'Toshkent shahri',
      },
    ]);
  });

  it('never emits an answer key row for a choice/true_false question, even if a stray source row shares its questionId', () => {
    const questions: FreezeQuestionInput[] = [
      {
        attemptQuestionId: 'aq-1',
        questionId: 'q-1',
        questionType: 'single_choice',
        options: [{ optionId: 'opt-1a', sortOrder: 0, text: 'A' }],
      },
    ];
    const correctness: OptionCorrectnessSourceRow[] = [{ id: 'opt-1a', isCorrect: true }];
    const strayKey: ShortAnswerKeySourceRow[] = [
      { questionId: 'q-1', matchMode: 'exact', answerNorm: 'stray', answerText: 'Stray' },
    ];

    const { answerKeyRows } = buildFrozenSnapshotRows(questions, correctness, strayKey);
    expect(answerKeyRows).toEqual([]);
  });

  it('throws (does not silently omit the row) when a live option has no correctness source row', () => {
    const questions: FreezeQuestionInput[] = [
      {
        attemptQuestionId: 'aq-1',
        questionId: 'q-1',
        questionType: 'single_choice',
        options: [{ optionId: 'opt-missing', sortOrder: 0, text: 'A' }],
      },
    ];
    expect(() => buildFrozenSnapshotRows(questions, [], [])).toThrow();
  });

  it('throws (does not silently freeze zero rows) when a short_answer question has no answer-key source rows', () => {
    // THE ASYMMETRY (item 4, 2026-08-09 re-review): short_answer questions always have
    // an empty `options` array, so the per-option throw above never runs for one — this
    // is the only check that can catch a missing key before it freezes silently.
    const questions: FreezeQuestionInput[] = [
      {
        attemptQuestionId: 'aq-1',
        questionId: 'q-missing-key',
        questionType: 'short_answer',
        options: [],
      },
    ];
    expect(() => buildFrozenSnapshotRows(questions, [], [])).toThrow();
  });

  it('does not let one short_answer question with keys mask a sibling question with none', () => {
    const questions: FreezeQuestionInput[] = [
      { attemptQuestionId: 'aq-ok', questionId: 'q-ok', questionType: 'short_answer', options: [] },
      {
        attemptQuestionId: 'aq-missing',
        questionId: 'q-missing',
        questionType: 'short_answer',
        options: [],
      },
    ];
    const keys: ShortAnswerKeySourceRow[] = [
      { questionId: 'q-ok', matchMode: 'exact', answerNorm: 'parij', answerText: 'Parij' },
    ];
    expect(() => buildFrozenSnapshotRows(questions, [], keys)).toThrow();
  });
});
