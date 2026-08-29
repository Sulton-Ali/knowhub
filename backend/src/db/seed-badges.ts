import { eq } from 'drizzle-orm';

import type { DbClient } from './client';
import { badges, badge_translations } from './schema';

/**
 * The MVP badge catalogue (docs/06-ROADMAP.md Phase 6, docs/04-DATA-MODEL.md § 8).
 * Six `automatic` badges covering the four rule types, plus one `manual` badge a teacher
 * can hand out. `points_reward` values are this task's own judgement — small and
 * increasing with the badge's difficulty; `teachers-choice` carries no points, since a
 * teacher choosing WHEN to award it is the reward.
 *
 * Idempotent, keyed on `slug` (`badges.slug` is `UNIQUE`) — running `db:seed` twice
 * yields one row per slug, not a duplicate or an error.
 *
 * On conflict, the `badges` row is left COMPLETELY untouched (`ON CONFLICT (slug) DO
 * NOTHING`) — not even `is_active`. This diverges from `seedDefaultCategory`'s
 * (`seed.ts`) `categories` pattern, which force-sets `is_active` back to `true` on every
 * re-seed via `onConflictDoUpdate({ set: { isActive: true } })`. That precedent does not
 * apply here: `is_active = false` on a badge is a deliberate catalogue-retirement action
 * (owner ruling 2026-08-29, `BADGE_INACTIVE`) that blocks BOTH the automatic evaluator
 * and the manual-award endpoint. A re-seed silently flipping a retired badge back to
 * active would undo that decision behind the admin's back. `kind`, `rule` and
 * `points_reward` are likewise never touched on conflict, for the pre-existing reason: a
 * re-seed only needs to guarantee the row and its slug exist, not overwrite whatever an
 * admin has since edited through the catalogue (reviewer MINOR-2). Translations are still
 * upserted on every run, same as before — reseeding a name/description is exactly
 * seeding, and it carries no consequence like a rule or points or active-state change
 * would.
 */
type SeedBadgeTranslation = { locale: 'uz' | 'ru' | 'en'; name: string; description: string };

type SeedBadgeSpec = {
  slug: string;
  kind: 'automatic' | 'manual';
  rule: Record<string, unknown> | null;
  pointsReward: number;
  translations: SeedBadgeTranslation[];
};

const BADGE_SEED: SeedBadgeSpec[] = [
  {
    slug: 'first-pass',
    kind: 'automatic',
    rule: { type: 'tests_passed', count: 1 },
    pointsReward: 10,
    translations: [
      {
        locale: 'uz',
        name: "Birinchi g'alaba",
        description: 'Birinchi testni muvaffaqiyatli topshirdingiz',
      },
      { locale: 'ru', name: 'Первая победа', description: 'Вы успешно сдали первый тест' },
      { locale: 'en', name: 'First Pass', description: 'You passed your first test' },
    ],
  },
  {
    slug: 'five-passed',
    kind: 'automatic',
    rule: { type: 'tests_passed', count: 5 },
    pointsReward: 25,
    translations: [
      { locale: 'uz', name: 'Besh test', description: '5 ta testni muvaffaqiyatli topshirdingiz' },
      { locale: 'ru', name: 'Пять тестов', description: 'Вы успешно сдали 5 тестов' },
      { locale: 'en', name: 'Five Down', description: 'You passed 5 tests' },
    ],
  },
  {
    slug: 'twenty-five-passed',
    kind: 'automatic',
    rule: { type: 'tests_passed', count: 25 },
    pointsReward: 50,
    translations: [
      {
        locale: 'uz',
        name: 'Yigirma besh test',
        description: '25 ta testni muvaffaqiyatli topshirdingiz',
      },
      { locale: 'ru', name: 'Двадцать пять тестов', description: 'Вы успешно сдали 25 тестов' },
      { locale: 'en', name: 'Quarter Century', description: 'You passed 25 tests' },
    ],
  },
  {
    slug: 'hundred-points',
    kind: 'automatic',
    rule: { type: 'total_points', points: 100 },
    pointsReward: 15,
    translations: [
      { locale: 'uz', name: 'Yuz ball', description: "Jami 100 ball to'pladingiz" },
      { locale: 'ru', name: 'Сто баллов', description: 'Вы набрали 100 баллов' },
      { locale: 'en', name: 'Century', description: 'You earned 100 points' },
    ],
  },
  {
    slug: 'thousand-points',
    kind: 'automatic',
    rule: { type: 'total_points', points: 1000 },
    pointsReward: 50,
    translations: [
      { locale: 'uz', name: 'Ming ball', description: "Jami 1000 ball to'pladingiz" },
      { locale: 'ru', name: 'Тысяча баллов', description: 'Вы набрали 1000 баллов' },
      { locale: 'en', name: 'Grand Master', description: 'You earned 1000 points' },
    ],
  },
  {
    slug: 'perfect-score',
    kind: 'automatic',
    rule: { type: 'perfect_score' },
    pointsReward: 20,
    translations: [
      {
        locale: 'uz',
        name: 'Mukammal natija',
        description: 'Testni 100% natija bilan topshirdingiz',
      },
      { locale: 'ru', name: 'Идеальный результат', description: 'Вы сдали тест на 100%' },
      { locale: 'en', name: 'Perfect Score', description: 'You scored 100% on a test' },
    ],
  },
  {
    slug: 'teachers-choice',
    kind: 'manual',
    rule: null,
    pointsReward: 0,
    translations: [
      {
        locale: 'uz',
        name: "O'qituvchi tanlovi",
        description: "O'qituvchi tomonidan alohida taqdirlandingiz",
      },
      {
        locale: 'ru',
        name: 'Выбор учителя',
        description: 'Вы отмечены преподавателем за особые заслуги',
      },
      { locale: 'en', name: "Teacher's Choice", description: 'Personally awarded by a teacher' },
    ],
  },
];

export async function seedBadges(client: DbClient): Promise<void> {
  for (const spec of BADGE_SEED) {
    const insertedRows = await client.db
      .insert(badges)
      .values({
        slug: spec.slug,
        kind: spec.kind,
        rule: spec.rule,
        pointsReward: spec.pointsReward,
        isActive: true,
      })
      .onConflictDoNothing({ target: badges.slug })
      .returning({ id: badges.id });

    let badgeId = insertedRows[0]?.id;
    if (badgeId === undefined) {
      // The insert conflicted — the row already exists and was left untouched (see the
      // doc comment above). Read its id back so translations still upsert below.
      const existingRows = await client.db
        .select({ id: badges.id })
        .from(badges)
        .where(eq(badges.slug, spec.slug))
        .limit(1);
      badgeId = existingRows[0]?.id;
    }

    if (badgeId === undefined) {
      throw new Error(`Failed to seed badge ${spec.slug}`);
    }

    for (const translation of spec.translations) {
      await client.db
        .insert(badge_translations)
        .values({ badgeId, ...translation })
        .onConflictDoUpdate({
          target: [badge_translations.badgeId, badge_translations.locale],
          set: { name: translation.name, description: translation.description },
        });
    }
  }
}
