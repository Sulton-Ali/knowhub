/**
 * Pure pool-sampling and shuffling for attempt start (docs/06-ROADMAP.md Phase 5: "pool
 * sampling, question and option shuffling"; docs/04-DATA-MODEL.md § 6: "`question_count`
 * may be less than the pool size — that is the point. A 60-question pool sampled down to
 * 20 means two students almost never see the same paper."). No DB access, no randomness
 * source baked in — every function takes an injectable `rng` (defaulting to `Math.random`)
 * so tests can pin the outcome without mocking the global.
 *
 * SELECTING which questions appear and ORDERING how they are shown are two separate
 * decisions:
 *   - Selection (`selectAndOrderPoolQuestions`'s sampling step) is always random when the
 *     pool is larger than `questionCount` — that is the pool feature itself, and it does
 *     not depend on `shuffle_questions`. A test with `shuffle_questions = false` still
 *     samples a random subset; it only stops randomising the DISPLAY ORDER of that subset.
 *   - `shuffle_questions` / `shuffle_options` control ordering only: shuffled when true,
 *     the pool/option's own authored `sortOrder` otherwise.
 *
 * The caller (T4's start service) must have already checked `poolSize >= questionCount`
 * (`attempt-eligibility.ts`) before calling `selectAndOrderPoolQuestions` — this file does
 * not re-check it, and `.slice(0, questionCount)` silently returns fewer than
 * `questionCount` items if that invariant does not hold.
 *
 * No seed is stored anywhere: the sampled/ordered result is frozen straight into
 * `attempt_questions.sortOrder` / `attempt_question_options.sortOrder`, and THAT frozen
 * order — not a reproducible seed — is what makes resume return the identical paper.
 */

/** Fisher–Yates. Does not mutate `items`. */
export function shuffleArray<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = result[i]!;
    const b = result[j]!;
    result[i] = b;
    result[j] = a;
  }
  return result;
}

export type PoolEntryForSampling = { questionId: string; sortOrder: number };

export function selectAndOrderPoolQuestions(
  pool: readonly PoolEntryForSampling[],
  questionCount: number,
  shuffleQuestions: boolean,
  rng: () => number = Math.random,
): string[] {
  const sampled = shuffleArray(pool, rng).slice(0, questionCount);
  const ordered = shuffleQuestions
    ? shuffleArray(sampled, rng)
    : sampled.slice().sort((a, b) => a.sortOrder - b.sortOrder);
  return ordered.map((entry) => entry.questionId);
}

export type OptionForSampling = { sortOrder: number };

export function orderOptions<T extends OptionForSampling>(
  options: readonly T[],
  shuffleOptions: boolean,
  rng: () => number = Math.random,
): T[] {
  return shuffleOptions
    ? shuffleArray(options, rng)
    : options.slice().sort((a, b) => a.sortOrder - b.sortOrder);
}
