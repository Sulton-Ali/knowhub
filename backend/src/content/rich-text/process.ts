/**
 * The module's public entry point — ADR-005.
 *
 * `RichTextDocument` is a structural type: any parsed JSON object with `type: 'doc'`
 * satisfies it with one `as`, and a validator/renderer/extractor exported as three
 * independent functions gives a caller three chances to skip validation and call the
 * renderer directly. `processRichText` collapses that surface to one function that takes
 * `unknown` and only ever returns the three columns together, always built from the same
 * validated tree (`docs/04-DATA-MODEL.md` § Translations — `body_json`/`body_html`/
 * `body_text`). Skipping validation is not expressible through this function.
 *
 * `validateRichText`/`renderRichTextToHtml`/`extractPlainText` stay separately importable
 * *within* this module (and its tests) for unit coverage; they are simply not part of the
 * package's public barrel (`index.ts`).
 */
import { extractPlainText } from './extract-text';
import { renderRichTextToHtml } from './render-html';
import { validateRichText, type RichTextDocument } from './validate';

export type ProcessedRichText = {
  bodyJson: RichTextDocument;
  bodyHtml: string;
  bodyText: string;
};

/**
 * Validates `input` against the ADR-005 allow-list and derives the HTML and plain-text
 * columns from the validated tree. Throws `RichTextValidationError` — never returns a
 * partial or cleaned-up result for rejected input.
 */
export function processRichText(input: unknown): ProcessedRichText {
  const bodyJson = validateRichText(input);
  return {
    bodyJson,
    bodyHtml: renderRichTextToHtml(bodyJson),
    bodyText: extractPlainText(bodyJson),
  };
}
