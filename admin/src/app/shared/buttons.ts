/**
 * One shared style per action-button variant, used everywhere in the admin app — owner
 * finding 2026-09-13 ("Use the same button style for all action buttons, like on the
 * /badges page. Action buttons should be identical.").
 *
 * "Identical" means two things, not one:
 *  1. Every full-size variant below shares the SAME box: height (`--kh-control-height`),
 *     radius (`--kh-radius-control`), padding, font size (`--kh-text-base` — the /badges
 *     page is the reference, so this matches its font size, not the smaller
 *     `--kh-text-sm`), transition, `cursor-pointer`, `whitespace-nowrap` (a label never
 *     wraps inside a fixed-height box), focus-visible ring and disabled state. Variants
 *     differ ONLY in colour (background/border/text/hover). `buttons.spec.ts` asserts
 *     this with a set-equality check against a frozen base token list, so an appended
 *     override (e.g. a stray `h-8`) fails the test instead of silently winning or losing
 *     the Tailwind cascade.
 *  2. The SAME action type gets the SAME variant on every page — not "primary and
 *     secondary both look fine", but "every Save button in the app is BTN_PRIMARY, every
 *     Edit button is BTN_SECONDARY", etc. Owner ruling 2026-09-13, take the `/badges`
 *     page as the visual reference for each row:
 *
 *       Create / Add / New / Add root / Add child          -> BTN_PRIMARY
 *       Save / Submit / Approve / Confirm (non-destructive) -> BTN_PRIMARY
 *       Edit                                                -> BTN_SECONDARY
 *       View / Open / Details                               -> BTN_GHOST
 *       Cancel / Back (a form/dialog's own Cancel, not a breadcrumb "back" link)
 *                                                            -> BTN_SECONDARY
 *       Refresh / Reload / Search / "Load more" pagination  -> BTN_SECONDARY
 *       Delete / Reject / Revoke — the ARMING click of a
 *       two-step confirm flow                                -> BTN_DANGER_STROKED
 *       Confirm delete / any ONE-step destructive submit
 *       (no separate arm-then-confirm step)                  -> BTN_DANGER
 *       Icon-only (close X, hamburger menu)                  -> BTN_ICON
 *
 * A future page MUST follow this table rather than inventing a new pairing. There is no
 * small/compact variant — "Load more" uses the same full-size `BTN_SECONDARY` as every
 * other secondary action (owner ruling 2026-09-13: one size everywhere, no exceptions).
 */

const BASE =
  'flex h-[var(--kh-control-height)] items-center justify-center gap-2 ' +
  'rounded-[var(--kh-radius-control)] px-4 text-[var(--kh-text-base)] font-medium ' +
  'whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-2 ' +
  'focus-visible:outline-offset-2 focus-visible:outline-[var(--kh-color-accent)] ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

/** Create / Add / New / Save / Submit / Approve / a non-destructive Confirm. */
export const BTN_PRIMARY = `${BASE} bg-[var(--kh-color-accent)] text-white hover:bg-[var(--kh-color-accent-hover)]`;

/** Edit / Cancel / Back (form-level) / Refresh / Reload / Search / "Load more". */
export const BTN_SECONDARY = `${BASE} border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] text-[var(--kh-color-text-2)] hover:bg-[var(--kh-color-subtle)]`;

/** Confirm delete / any one-step destructive submit — solid red fill, one shade darker
 * on hover (`--kh-status-rejected-hover`, added alongside the rest of the rejected-status
 * tokens — tokens.css had no darker shade to reuse, same "-hover" pattern as
 * `--kh-color-accent-hover`). */
export const BTN_DANGER = `${BASE} bg-[var(--kh-status-rejected-text)] text-white hover:bg-[var(--kh-status-rejected-hover)]`;

/** Delete / Reject / Revoke — the arming click of a two-step confirm flow, before the
 * destructive submit. */
export const BTN_DANGER_STROKED = `${BASE} border border-[var(--kh-status-rejected-border)] bg-[var(--kh-color-surface)] text-[var(--kh-status-rejected-text)] hover:bg-[var(--kh-status-rejected-bg)]`;

/** View / Open / Details — same box as every other button, but no fill or border until
 * hover, so it reads as the lowest-emphasis action in a row. */
export const BTN_GHOST = `${BASE} text-[var(--kh-color-accent)] hover:bg-[var(--kh-color-subtle)] hover:text-[var(--kh-color-accent-hover)]`;

/** Icon-only — close (X), hamburger menu. Square instead of text-padded, otherwise the
 * same height/radius/focus/disabled base as every other variant. */
export const BTN_ICON =
  'flex h-[var(--kh-control-height)] w-[var(--kh-control-height)] shrink-0 items-center ' +
  'justify-center rounded-[var(--kh-radius-control)] cursor-pointer text-[var(--kh-color-text-2)] ' +
  'transition-colors hover:bg-[var(--kh-color-subtle)] focus-visible:outline-2 ' +
  'focus-visible:outline-offset-2 focus-visible:outline-[var(--kh-color-accent)] ' +
  'disabled:cursor-not-allowed disabled:opacity-60';
