import type { DbClient } from './client';
import { badges, badge_translations } from './schema';

/**
 * The MVP badge catalogue (docs/06-ROADMAP.md Phase 6, docs/04-DATA-MODEL.md § 8).
 * Six `automatic` badges covering the four rule types, plus one `manual` badge a teacher
 * can hand out. `points_reward` values are this task's own judgement — small and
 * increasing with the badge's difficulty; `teachers-choice` carries no points, since a
 * teacher choosing WHEN to award it is the reward.
 *
 * Idempotent, keyed on `slug` (`badges.slug` is `UNIQUE`) via `onConflictDoUpdate`, the
 * same pattern `seedDefaultCategory` (`seed.ts`) uses for `categories.slug` — running
 * `db:seed` twice yields one row per slug, not a duplicate or an error.
 *
 * On conflict, only `is_active` is force-set back to `true` — the same narrow footprint
 * `seedDefaultCategory` uses for `categories` (`set: { isActive: true }`). `kind`, `rule`
 * and `points_reward` are deliberately left out of the update set: a re-seed only needs
 * to guarantee the row and its slug exist and are active, not to overwrite whatever an
 * admin has since edited through the catalogue. Widening this to every column (as an
 * earlier version of this seed did) would silently clobber a manual edit on every
 * `db:seed` run. Translations are still upserted on every run, same as before — reseeding
 * a name/description is exactly seeding, and it carries no consequence like a rule or
 * points change would (reviewer MINOR-2).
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
    const [badge] = await client.db
      .insert(badges)
      .values({
        slug: spec.slug,
        kind: spec.kind,
        rule: spec.rule,
        pointsReward: spec.pointsReward,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: badges.slug,
        set: { isActive: true },
      })
      .returning({ id: badges.id });

    if (!badge) {
      throw new Error(`Failed to seed badge ${spec.slug}`);
    }

    for (const translation of spec.translations) {
      await client.db
        .insert(badge_translations)
        .values({ badgeId: badge.id, ...translation })
        .onConflictDoUpdate({
          target: [badge_translations.badgeId, badge_translations.locale],
          set: { name: translation.name, description: translation.description },
        });
    }
  }
}
