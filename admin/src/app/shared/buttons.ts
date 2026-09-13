/**
 * One shared style per action-button variant, used everywhere in the admin app — owner
 * finding 2026-09-13 ("Use the same button style for all action buttons, like on the
 * /badges page. Action buttons should be identical.").
 *
 * "Identical" means two things, not one:
 *  1. Every variant below shares the SAME box: height (`--kh-control-height`), radius
 *     (`--kh-radius-control`), padding, font size (`--kh-text-sm`), transition,
 *     focus-visible ring and disabled state. Variants differ ONLY in colour (background/
 *     border/text). `buttons.spec.ts` asserts this so a variant cannot drift.
 *  2. The SAME action type gets the SAME variant on every page — not "primary and
 *     secondary both look fine", but "every Save button in the app is BTN_PRIMARY, every
 *     Edit button is BTN_SECONDARY", etc. Owner ruling 2026-09-13, take the `/badges`
 *     page as the visual reference for each row:
 *
 *       Create / Add / New / Add root / Add child        -> BTN_PRIMARY
 *       Save / Submit / Approve / Confirm (non-destructive) -> BTN_PRIMARY
 *       Edit                                              -> BTN_SECONDARY
 *       View / Open / Details                             -> BTN_GHOST
 *       Cancel / Back (a form/dialog's own Cancel, not a breadcrumb "back" link)
 *                                                          -> BTN_SECONDARY
 *       Delete / Reject / Revoke (the arming click)        -> BTN_DANGER_STROKED
 *       Confirm delete / confirm destructive               -> BTN_DANGER
 *       Refresh / Reload / Search                          -> BTN_SECONDARY
 *       Icon-only (close X, hamburger menu)                -> BTN_ICON
 *
 * A future page MUST follow this table rather than inventing a new pairing.
 *
 * `BTN_SM` is the one deliberate exception to rule 1 above: it is a small, SELF-CONTAINED
 * button (not a modifier meant to be concatenated onto `BTN_SECONDARY` etc.) for the
 * pagination "Load more" affordance, which has always rendered smaller than a page-level
 * action button. It is not composed with another variant because Tailwind does not
 * guarantee that a later class in the same `class` attribute wins over an earlier one for
 * the same CSS property — that depends on the order utilities are generated in the
 * compiled stylesheet, not on the order they appear in the attribute — so combining two
 * conflicting `h-*`/`px-*` utilities from two different constants would be fragile.
 */

const BASE =
  'flex h-[var(--kh-control-height)] items-center justify-center gap-2 ' +
  'rounded-[var(--kh-radius-control)] px-4 text-[var(--kh-text-sm)] font-medium ' +
  'transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-[var(--kh-color-accent)] ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

/** Create / Add / New / Save / Submit / Approve / a non-destructive Confirm. */
export const BTN_PRIMARY = `${BASE} bg-[var(--kh-color-accent)] text-white hover:bg-[var(--kh-color-accent-hover)]`;

/** Edit / Cancel / Back (form-level) / Refresh / Reload / Search. */
export const BTN_SECONDARY = `${BASE} border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] text-[var(--kh-color-text-2)]`;

/** Confirm delete / confirm any destructive action — solid red fill. */
export const BTN_DANGER = `${BASE} bg-[var(--kh-status-rejected-text)] text-white`;

/** Delete / Reject / Revoke — the arming click, before the destructive confirm. */
export const BTN_DANGER_STROKED = `${BASE} border border-[var(--kh-status-rejected-border)] bg-[var(--kh-color-surface)] text-[var(--kh-status-rejected-text)] hover:bg-[var(--kh-status-rejected-bg)]`;

/** View / Open / Details — same box as every other button, but no fill or border until
 * hover, so it reads as the lowest-emphasis action in a row. */
export const BTN_GHOST = `${BASE} text-[var(--kh-color-accent)] hover:bg-[var(--kh-color-subtle)] hover:text-[var(--kh-color-accent-hover)]`;

/** Icon-only — close (X), hamburger menu. Square instead of text-padded, otherwise the
 * same height/radius/focus/disabled base as every other variant. */
export const BTN_ICON =
  'flex h-[var(--kh-control-height)] w-[var(--kh-control-height)] shrink-0 items-center ' +
  'justify-center rounded-[var(--kh-radius-control)] text-[var(--kh-color-text-2)] ' +
  'transition-colors hover:bg-[var(--kh-color-subtle)] focus-visible:outline-2 ' +
  'focus-visible:outline-offset-2 focus-visible:outline-[var(--kh-color-accent)] ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

/** Small, self-contained "Load more" button — see the file header comment for why this is
 * not a composable modifier. */
export const BTN_SM =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] border ' +
  'border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-[14px] ' +
  'text-[13px] font-medium text-[var(--kh-color-text-2)] transition-colors ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 ' +
  'focus-visible:outline-[var(--kh-color-accent)] disabled:cursor-not-allowed disabled:opacity-60';
