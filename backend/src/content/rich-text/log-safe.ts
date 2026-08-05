/**
 * Client-controlled strings (a node `type`, an attribute or mark name) get interpolated
 * into `RichTextValidationError.message`, which the API's exception filter logs. Without
 * this, a hostile value can inject newlines to forge extra log lines, or a very long value
 * can flood the log. Call this on any client-controlled string before it reaches a message
 * (hard rule 10 — never log unbounded/unsanitised client input).
 */
const MAX_LOGGED_VALUE_LENGTH = 100;

const CONTROL_CHARS_PATTERN =
  // eslint-disable-next-line no-control-regex -- deliberately stripping control characters
  /[\x00-\x1f\x7f]/g;

export function sanitizeForLog(value: unknown): string {
  const str = typeof value === 'string' ? value : String(value);
  const stripped = str.replace(CONTROL_CHARS_PATTERN, '');
  return stripped.length > MAX_LOGGED_VALUE_LENGTH
    ? `${stripped.slice(0, MAX_LOGGED_VALUE_LENGTH)}…(truncated)`
    : stripped;
}
