import type { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

/**
 * Mirrors `moderationRejectRequestSchema`'s `reason` rule — `04-DATA-MODEL.md` § 9's
 * `rejection_needs_reason` DB check is `length(trim(reason)) >= 10`, and Angular's own
 * `Validators.minLength` counts the raw (untrimmed) string, which would accept
 * whitespace-padded input the server rejects.
 */
export function trimmedMinLength(min: number): ValidatorFn {
  return (control: AbstractControl<string | null>): ValidationErrors | null => {
    const value = control.value ?? '';
    return value.trim().length >= min ? null : { trimmedMinLength: { requiredLength: min } };
  };
}
