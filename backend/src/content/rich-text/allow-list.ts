/**
 * ProseMirror node/mark allow-list — ADR-005 (`docs/03-ARCHITECTURE.md`).
 *
 * This file is the single source of truth for what a rich-text document may contain.
 * `validate.ts` rejects anything outside it; nothing here is ever stripped-and-accepted.
 * The `web/` TipTap editor (a later phase) must configure exactly this set of node/mark
 * extensions — matching this file keeps "what the client can produce" and "what the
 * server accepts" identical, so a legitimate document is never rejected and no gap opens
 * up between the two.
 *
 * Each entry lists the attributes it accepts, keyed by attribute name, mapped to a
 * validator for that attribute's value. An attribute not listed here is rejected if the
 * client sends it — this is what stops an `onClick`/`style`/`onerror` style attribute
 * from riding in on an otherwise-allowed node.
 */

export type AttrValidator = (value: unknown) => boolean;

export type NodeAllowSpec = {
  /** Attribute name -> validator. Missing here is missing, not merely unvalidated. */
  attrs: Readonly<Record<string, AttrValidator>>;
};

export type MarkAllowSpec = {
  attrs: Readonly<Record<string, AttrValidator>>;
};

/** Accepts `value` or `null`/`undefined` (an attribute the client omitted). */
function nullable(validator: AttrValidator): AttrValidator {
  return (value: unknown) => value === null || value === undefined || validator(value);
}

function isBoundedString(maxLength: number): AttrValidator {
  return (value: unknown) =>
    typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

/**
 * `http:`/`https:` only. `javascript:`, `data:`, `vbscript:`, `file:` and anything else
 * are rejected — this is the whole defence against a link/image attribute carrying
 * executable content, since the allow-list has no sanitiser to fall back on.
 */
const isSafeUrl: AttrValidator = (value: unknown) => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2000) {
    return false;
  }
  let parsed: URL;
  try {
    // Relative URLs (e.g. `/media/...`) resolve against this fixed https base, so a
    // same-origin-style path is accepted while an absolute `javascript:`/`data:` URL is
    // still evaluated on its own scheme, not the base's.
    parsed = new URL(value, 'https://knowhub.invalid/');
  } catch {
    return false;
  }
  return parsed.protocol === 'https:' || parsed.protocol === 'http:';
};

const ALLOWED_HEADING_LEVELS = new Set([2, 3, 4]);
const isHeadingLevel: AttrValidator = (value: unknown) =>
  typeof value === 'number' && ALLOWED_HEADING_LEVELS.has(value);

const isOrderedListStart: AttrValidator = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 100_000;

/** `language-xxx` ends up in an HTML `class` attribute — keep the character set tight. */
const CODE_LANGUAGE_PATTERN = /^[a-z0-9][a-z0-9+#.-]{0,19}$/i;
const isCodeLanguage: AttrValidator = (value: unknown) =>
  typeof value === 'string' && CODE_LANGUAGE_PATTERN.test(value);

/**
 * Node types a document may contain. `doc` must be the root (enforced in `validate.ts`);
 * `text` is the only node carrying a `text` string and `marks`, and is handled directly
 * in `validate.ts` rather than listed here.
 *
 * | Node             | Attrs                | Why it is safe                                                          |
 * | ---------------- | --------------------- | ------------------------------------------------------------------------- |
 * | `doc`            | none                   | Structural root only                                                      |
 * | `paragraph`      | none                   | Plain block, no attributes to abuse                                       |
 * | `heading`        | `level` ∈ {2,3,4}      | h1 reserved for the page title; enum-checked                              |
 * | `bulletList`     | none                   | Structural only                                                           |
 * | `orderedList`    | `start` — bounded int  | Numeric only, capped, cannot carry markup                                 |
 * | `listItem`       | none                   | Structural only                                                           |
 * | `blockquote`     | none                   | Structural only                                                           |
 * | `codeBlock`      | `language` — enum pattern | Rendered into a `class` attribute; pattern blocks quotes/angle brackets |
 * | `hardBreak`      | none                   | Renders to a bare `<br>`                                                  |
 * | `horizontalRule` | none                   | Renders to a bare `<hr>`                                                  |
 * | `image`          | `src`, `alt`, `title`  | `src` is scheme-checked (`isSafeUrl`); alt/title are plain bounded text   |
 */
export const NODE_ALLOW_LIST: Readonly<Record<string, NodeAllowSpec>> = Object.freeze({
  doc: { attrs: {} },
  paragraph: { attrs: {} },
  heading: { attrs: { level: isHeadingLevel } },
  bulletList: { attrs: {} },
  orderedList: { attrs: { start: nullable(isOrderedListStart) } },
  listItem: { attrs: {} },
  blockquote: { attrs: {} },
  codeBlock: { attrs: { language: nullable(isCodeLanguage) } },
  hardBreak: { attrs: {} },
  horizontalRule: { attrs: {} },
  image: {
    attrs: {
      src: isSafeUrl,
      alt: nullable(isBoundedString(2000)),
      title: nullable(isBoundedString(2000)),
    },
  },
});

/**
 * Mark types a `text` node may carry.
 *
 * | Mark        | Attrs   | Why it is safe                                                                            |
 * | ----------- | ------- | -------------------------------------------------------------------------------------------- |
 * | `bold`      | none    | Renders to `<strong>`, no attributes                                                         |
 * | `italic`    | none    | Renders to `<em>`, no attributes                                                              |
 * | `underline` | none    | Renders to `<u>`, no attributes                                                                |
 * | `strike`    | none    | Renders to `<s>`, no attributes                                                                |
 * | `code`      | none    | Renders to inline `<code>`, no attributes                                                      |
 * | `link`      | `href`  | Scheme-checked (`isSafeUrl`); `rel`/`target` are server-forced on render, never taken from the client |
 */
export const MARK_ALLOW_LIST: Readonly<Record<string, MarkAllowSpec>> = Object.freeze({
  bold: { attrs: {} },
  italic: { attrs: {} },
  underline: { attrs: {} },
  strike: { attrs: {} },
  code: { attrs: {} },
  link: { attrs: { href: isSafeUrl } },
});

export const ALLOWED_NODE_TYPES: ReadonlySet<string> = new Set(Object.keys(NODE_ALLOW_LIST));
export const ALLOWED_MARK_TYPES: ReadonlySet<string> = new Set(Object.keys(MARK_ALLOW_LIST));
