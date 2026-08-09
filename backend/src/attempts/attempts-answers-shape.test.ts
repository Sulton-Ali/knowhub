import { describe, expect, it } from 'vitest';

import { validateAnswerShape } from './attempts-answers.service';

/**
 * Direct unit tests for `validateAnswerShape` (owner ruling, 2026-08-09 — "bad data must
 * never reach the database"). Pure function, no DB, so every rule combination is a fast
 * branch here rather than a Testcontainers round trip; `attempts-answers.integration.test.ts`
 * covers the same rules end to end through the real HTTP endpoint, proving this function is
 * actually wired in, not just correct in isolation.
 */
describe('validateAnswerShape', () => {
  it('accepts a single option on single_choice', () => {
    expect(
      validateAnswerShape('single_choice', { selectedOptionIds: ['a'], textAnswer: null }),
    ).toEqual([]);
  });

  it('accepts zero options (deselected) on single_choice', () => {
    expect(
      validateAnswerShape('single_choice', { selectedOptionIds: [], textAnswer: null }),
    ).toEqual([]);
  });

  it('rejects two options on single_choice', () => {
    expect(
      validateAnswerShape('single_choice', { selectedOptionIds: ['a', 'b'], textAnswer: null }),
    ).toEqual([{ path: 'selectedOptionIds', code: 'TOO_MANY_OPTIONS' }]);
  });

  it('rejects two options on true_false', () => {
    expect(
      validateAnswerShape('true_false', { selectedOptionIds: ['a', 'b'], textAnswer: null }),
    ).toEqual([{ path: 'selectedOptionIds', code: 'TOO_MANY_OPTIONS' }]);
  });

  it('accepts multiple DISTINCT options on multi_choice', () => {
    expect(
      validateAnswerShape('multi_choice', {
        selectedOptionIds: ['a', 'b', 'c'],
        textAnswer: null,
      }),
    ).toEqual([]);
  });

  it('rejects a duplicate option id, regardless of type', () => {
    expect(
      validateAnswerShape('multi_choice', { selectedOptionIds: ['a', 'a'], textAnswer: null }),
    ).toEqual([{ path: 'selectedOptionIds', code: 'DUPLICATE_OPTION' }]);
    expect(
      validateAnswerShape('single_choice', { selectedOptionIds: ['a', 'a'], textAnswer: null }),
    ).toEqual([
      { path: 'selectedOptionIds', code: 'DUPLICATE_OPTION' },
      { path: 'selectedOptionIds', code: 'TOO_MANY_OPTIONS' },
    ]);
  });

  it('rejects a non-null textAnswer on a choice-type question', () => {
    expect(
      validateAnswerShape('single_choice', { selectedOptionIds: [], textAnswer: 'nope' }),
    ).toEqual([{ path: 'textAnswer', code: 'INVALID_FOR_TYPE' }]);
    expect(
      validateAnswerShape('multi_choice', { selectedOptionIds: [], textAnswer: 'nope' }),
    ).toEqual([{ path: 'textAnswer', code: 'INVALID_FOR_TYPE' }]);
    expect(
      validateAnswerShape('true_false', { selectedOptionIds: [], textAnswer: 'nope' }),
    ).toEqual([{ path: 'textAnswer', code: 'INVALID_FOR_TYPE' }]);
  });

  it('accepts a null textAnswer on short_answer (unanswered)', () => {
    expect(
      validateAnswerShape('short_answer', { selectedOptionIds: [], textAnswer: null }),
    ).toEqual([]);
  });

  it('accepts free text on short_answer', () => {
    expect(
      validateAnswerShape('short_answer', { selectedOptionIds: [], textAnswer: 'Parij' }),
    ).toEqual([]);
  });

  it('rejects a non-empty selectedOptionIds on short_answer, by rule — not by the coincidence of an empty frozen option set', () => {
    expect(
      validateAnswerShape('short_answer', { selectedOptionIds: ['a'], textAnswer: null }),
    ).toEqual([{ path: 'selectedOptionIds', code: 'INVALID_FOR_TYPE' }]);
  });

  it('short_answer never runs the textAnswer/type check — it has no such rule to violate', () => {
    // A non-null textAnswer alongside a non-empty selectedOptionIds on short_answer reports
    // ONLY the selectedOptionIds violation, not a second, meaningless textAnswer one.
    expect(
      validateAnswerShape('short_answer', { selectedOptionIds: ['a'], textAnswer: 'Parij' }),
    ).toEqual([{ path: 'selectedOptionIds', code: 'INVALID_FOR_TYPE' }]);
  });

  it('reports every violated rule at once, not just the first', () => {
    expect(
      validateAnswerShape('single_choice', {
        selectedOptionIds: ['a', 'a', 'b'],
        textAnswer: 'nope',
      }),
    ).toEqual([
      { path: 'selectedOptionIds', code: 'DUPLICATE_OPTION' },
      { path: 'textAnswer', code: 'INVALID_FOR_TYPE' },
      { path: 'selectedOptionIds', code: 'TOO_MANY_OPTIONS' },
    ]);
  });
});
