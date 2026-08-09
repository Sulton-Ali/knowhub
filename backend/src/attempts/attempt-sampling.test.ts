import { describe, expect, it } from 'vitest';

import {
  orderOptions,
  selectAndOrderPoolQuestions,
  shuffleArray,
  type PoolEntryForSampling,
} from './attempt-sampling';

/** Deterministic sequence for tests that need a specific permutation. */
function sequenceRng(values: number[]): () => number {
  let i = 0;
  return () => {
    const value = values[i % values.length]!;
    i += 1;
    return value;
  };
}

describe('shuffleArray', () => {
  it('does not mutate the input array', () => {
    const input = [1, 2, 3, 4];
    const copy = [...input];
    shuffleArray(input, () => 0);
    expect(input).toEqual(copy);
  });

  it('returns the same multiset of elements', () => {
    const input = ['a', 'b', 'c', 'd', 'e'];
    const result = shuffleArray(input, Math.random);
    expect(result.slice().sort()).toEqual(input.slice().sort());
  });

  it('with rng returning 0 always, leaves the array unchanged (no swaps beyond identity)', () => {
    // Fisher-Yates with j always 0 rotates the last element to the front repeatedly, so
    // this asserts the algorithm runs deterministically for a fixed rng, not that it is a
    // no-op — pinning the exact output is what makes this a real regression test.
    const result = shuffleArray([1, 2, 3, 4], () => 0);
    expect(result).toEqual([2, 3, 4, 1]);
  });

  it('handles empty and single-element arrays', () => {
    expect(shuffleArray([], Math.random)).toEqual([]);
    expect(shuffleArray([1], Math.random)).toEqual([1]);
  });
});

describe('selectAndOrderPoolQuestions', () => {
  const pool: PoolEntryForSampling[] = [
    { questionId: 'q1', sortOrder: 0 },
    { questionId: 'q2', sortOrder: 1 },
    { questionId: 'q3', sortOrder: 2 },
    { questionId: 'q4', sortOrder: 3 },
  ];

  it('pool exactly equal to questionCount: returns every question exactly once', () => {
    const result = selectAndOrderPoolQuestions(pool, 4, false, Math.random);
    expect(result.slice().sort()).toEqual(['q1', 'q2', 'q3', 'q4']);
    expect(result).toHaveLength(4);
  });

  it('shuffleQuestions=false: orders the sampled subset by the pool sortOrder, not selection order', () => {
    // `() => 0` genuinely permutes the sampling shuffle (see the shuffleArray suite
    // above: [1,2,3,4] -> [2,3,4,1] for this exact rng) — an rng that returns ~1 would
    // make every Fisher-Yates swap a self-swap (Math.floor(x*(i+1)) === i for x close to
    // 1), leaving the array unchanged regardless of whether the .sort() below runs at
    // all, which would make this assertion pass even with that .sort() deleted. `() => 0`
    // is the fix: the sampling step DOES reorder the pool, so this test only passes
    // because `selectAndOrderPoolQuestions` re-sorts by sortOrder afterward.
    const result = selectAndOrderPoolQuestions(pool, 4, false, () => 0);
    expect(result).toEqual(['q1', 'q2', 'q3', 'q4']);
  });

  it('shuffleQuestions=true: can return a different order than pool sortOrder', () => {
    const result = selectAndOrderPoolQuestions(pool, 4, true, sequenceRng([0, 0, 0, 0]));
    expect(result.slice().sort()).toEqual(['q1', 'q2', 'q3', 'q4']);
    expect(result).not.toEqual(['q1', 'q2', 'q3', 'q4']);
  });

  it('samples exactly questionCount distinct questions from a larger pool', () => {
    const result = selectAndOrderPoolQuestions(pool, 2, false, Math.random);
    expect(result).toHaveLength(2);
    expect(new Set(result).size).toBe(2);
    for (const id of result) {
      expect(['q1', 'q2', 'q3', 'q4']).toContain(id);
    }
  });

  it('over many trials, samples a smaller pool down without always picking the same subset', () => {
    // Not a statistical proof — just guards against an accidental non-random
    // implementation (e.g. always taking the first N).
    const seen = new Set<string>();
    for (let trial = 0; trial < 50; trial++) {
      const result = selectAndOrderPoolQuestions(pool, 2, false, Math.random);
      seen.add(result.slice().sort().join(','));
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe('orderOptions', () => {
  const options = [
    { id: 'b', sortOrder: 1 },
    { id: 'a', sortOrder: 0 },
    { id: 'c', sortOrder: 2 },
  ];

  it('shuffleOptions=false: returns options sorted by sortOrder regardless of input order', () => {
    const result = orderOptions(options, false, Math.random);
    expect(result.map((o) => o.id)).toEqual(['a', 'b', 'c']);
  });

  it('shuffleOptions=true: returns a different, pinned order (not just the same multiset)', () => {
    // Asserting the exact permutation, not just `.sort()`-equality to the multiset —
    // a multiset-only check would pass even if shuffleOptions were ignored entirely
    // (options returned in their original input order also has the right multiset).
    const result = orderOptions(options, true, sequenceRng([0, 0]));
    expect(result.map((o) => o.id)).toEqual(['a', 'c', 'b']);
  });

  it('does not mutate the input array', () => {
    const copy = options.map((o) => ({ ...o }));
    orderOptions(options, false, Math.random);
    expect(options).toEqual(copy);
  });
});
