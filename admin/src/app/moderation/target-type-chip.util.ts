import type { ModerationTargetType } from '@knowhub/contracts';

/**
 * Per-type tint classes for the moderation "Type" chip (`Main.dc.html` § queue table,
 * `AdminModerationDetail.dc.html` § meta row) — content, library, test and path each get
 * a distinct accent so a moderator can scan the column at a glance. `tokens.css` (Phase
 * 7.5 C1) defines the shared status-chip palette (`in_review`/`published`/…) but not a
 * per-type tint palette, and promoting one is out of this task's file scope
 * (`admin/src/app/moderation/**` only) — these stay component-local Tailwind arbitrary
 * values, the exact hex the mockups use.
 */
const TYPE_CHIP_TINT: Record<ModerationTargetType, string> = {
  content: 'bg-[#eef2ff] text-[#4338ca]',
  test: 'bg-[#f0f9ff] text-[#026aa2]',
  library_item: 'bg-[#f4f3ff] text-[#5925dc]',
  path: 'bg-[#fdf2fa] text-[#c11574]',
};

const CHIP_BASE =
  'inline-flex w-fit items-center rounded-[var(--kh-radius-chip)] px-[9px] py-[2px] text-[12px] font-medium';

export function targetTypeChipClass(type: ModerationTargetType): string {
  return `${CHIP_BASE} ${TYPE_CHIP_TINT[type]}`;
}
