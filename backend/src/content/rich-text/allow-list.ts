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
 *
 * Each node entry also lists a **content model**: which node types (and/or `'text'`) it
 * may directly contain, or `null` for a leaf that must never carry a `content` array at
 * all. `doc` deliberately is not in anyone's content list, including its own — the only
 * way a `doc` node is accepted is as the document root, which `validate.ts` checks
 * separately before the content-model walk even starts.
 */

/**
 * Sentinel returned by an `AttrValidator` to mean "reject this value". Anything else
 * returned is the accepted value — usually the input unchanged, but for a URL attribute
 * it is the *normalised* URL, so the string that was checked is the string that is later
 * rendered (see `isSafeHttpUrl` / `isSafeHref`).
 */
export const ATTR_INVALID: unique symbol = Symbol('ATTR_INVALID');

export type AttrValidator = (value: unknown) => unknown;

export type NodeAllowSpec = {
  /** Attribute name -> validator. Missing here is missing, not merely unvalidated. */
  attrs: Readonly<Record<string, AttrValidator>>;
  /**
   * Node types (and/or `'text'`) this node may directly contain, or `null` if it is a
   * leaf that must never carry a `content` array.
   */
  content: readonly string[] | null;
};

export type MarkAllowSpec = {
  attrs: Readonly<Record<string, AttrValidator>>;
};

/** Accepts `value` or `null`/`undefined` (an attribute the client omitted) unchanged; only
 * a present value is handed to `validator`. */
function nullable(validator: AttrValidator): AttrValidator {
  return (value: unknown) => (value === null || value === undefined ? value : validator(value));
}

function isBoundedString(maxLength: number): AttrValidator {
  return (value: unknown) =>
    typeof value === 'string' && value.length > 0 && value.length <= maxLength
      ? value
      : ATTR_INVALID;
}

const CONTROL_CHARS_PATTERN =
  // eslint-disable-next-line no-control-regex -- deliberately matching control characters
  /[\x00-\x1f\x7f]/;

/**
 * A same-origin-style path: exactly one leading `/`, never `//...` (protocol-relative,
 * resolves to a different host) or a path containing a backslash (browsers normalise a
 * backslash to `/` for special schemes, which lets `/\evil.example` behave like
 * `//evil.example`). No control characters anywhere.
 */
const RELATIVE_PATH_PATTERN = /^\/[^/\\]/;
function isSiteRelativePath(value: string): boolean {
  return (
    RELATIVE_PATH_PATTERN.test(value) && !value.includes('\\') && !CONTROL_CHARS_PATTERN.test(value)
  );
}

const MAILTO_ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set(['subject', 'body']);

function rejectUnlessSafeHttpHttps(parsed: URL): unknown {
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return ATTR_INVALID;
  }
  if (parsed.hostname.length === 0 || parsed.username.length > 0 || parsed.password.length > 0) {
    return ATTR_INVALID;
  }
  return parsed.href;
}

/**
 * Shared prefix checks for absolute URL attributes. Site-relative paths pass through
 * unchanged; absolute values are parsed with **no base** so a scheme-less value
 * (`evil.example`, `//evil.example`) cannot silently resolve against a fixed base.
 */
function parseUrlAttrValue(
  value: unknown,
):
  | { kind: 'relative'; value: string }
  | { kind: 'parsed'; parsed: URL; raw: string }
  | typeof ATTR_INVALID {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2000) {
    return ATTR_INVALID;
  }
  if (isSiteRelativePath(value)) {
    return { kind: 'relative', value };
  }
  try {
    return { kind: 'parsed', parsed: new URL(value), raw: value };
  } catch {
    return ATTR_INVALID;
  }
}

/**
 * For **`image.src`**: `http:`/`https:` absolute URLs or site-relative paths only —
 * no `mailto:`. Host must be non-empty with no embedded userinfo. `javascript:`, `data:`,
 * `vbscript:`, `file:`, protocol-relative `//host/...`, and bare `user:pw@host` rejected.
 * Accepted absolute values are the normalised `parsed.href`.
 */
const isSafeHttpUrl: AttrValidator = (value: unknown): unknown => {
  const parsedOrRelative = parseUrlAttrValue(value);
  if (parsedOrRelative === ATTR_INVALID) {
    return ATTR_INVALID;
  }
  if (parsedOrRelative.kind === 'relative') {
    return parsedOrRelative.value;
  }
  if (parsedOrRelative.parsed.protocol === 'mailto:') {
    return ATTR_INVALID;
  }
  return rejectUnlessSafeHttpHttps(parsedOrRelative.parsed);
};

/**
 * For **`link.href`**: same as `isSafeHttpUrl`, plus `mailto:` with a non-empty address
 * (pathname). Mailto query keys are limited to `subject` and `body` (case-sensitive);
 * other keys (`bcc`, `cc`, …) are rejected. Empty query is fine. Control characters in
 * the raw input are rejected; semicolons in the query string and control characters in
 * the decoded address (including percent-encoded controls and semicolons in pathname)
 * or query values (e.g. percent-encoded CRLF or `%3b` in `subject`/`body`) are also rejected.
 */
const isSafeHref: AttrValidator = (value: unknown): unknown => {
  const parsedOrRelative = parseUrlAttrValue(value);
  if (parsedOrRelative === ATTR_INVALID) {
    return ATTR_INVALID;
  }
  if (parsedOrRelative.kind === 'relative') {
    return parsedOrRelative.value;
  }
  const { parsed, raw } = parsedOrRelative;
  if (parsed.protocol === 'mailto:') {
    if (CONTROL_CHARS_PATTERN.test(raw)) {
      return ATTR_INVALID;
    }
    if (parsed.pathname.length === 0) {
      return ATTR_INVALID;
    }
    if (parsed.search.includes(';')) {
      return ATTR_INVALID;
    }
    let mailtoAddress: string;
    try {
      mailtoAddress = decodeURIComponent(parsed.pathname);
    } catch {
      return ATTR_INVALID;
    }
    if (CONTROL_CHARS_PATTERN.test(mailtoAddress) || mailtoAddress.includes(';')) {
      return ATTR_INVALID;
    }
    for (const key of parsed.searchParams.keys()) {
      if (!MAILTO_ALLOWED_QUERY_KEYS.has(key)) {
        return ATTR_INVALID;
      }
    }
    for (const value of parsed.searchParams.values()) {
      if (CONTROL_CHARS_PATTERN.test(value) || value.includes(';')) {
        return ATTR_INVALID;
      }
    }
    return parsed.href;
  }
  return rejectUnlessSafeHttpHttps(parsed);
};

export const ALLOWED_HEADING_LEVELS: ReadonlySet<number> = new Set([2, 3, 4]);
const isHeadingLevel: AttrValidator = (value: unknown) =>
  typeof value === 'number' && ALLOWED_HEADING_LEVELS.has(value) ? value : ATTR_INVALID;

export const MAX_ORDERED_LIST_START = 100_000;
const isOrderedListStart: AttrValidator = (value: unknown) =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= MAX_ORDERED_LIST_START
    ? value
    : ATTR_INVALID;

/** `language-xxx` ends up in an HTML `class` attribute — keep the character set tight. */
const CODE_LANGUAGE_PATTERN = /^[a-z0-9][a-z0-9+#.-]{0,19}$/i;
const isCodeLanguage: AttrValidator = (value: unknown) =>
  typeof value === 'string' && CODE_LANGUAGE_PATTERN.test(value) ? value : ATTR_INVALID;

/** Inline content: plain text and forced line breaks. No block node may appear here. */
const INLINE_CONTENT = ['text', 'hardBreak'] as const;
/** Top-level block content: what `doc`, `blockquote` and `listItem` may directly contain.
 * Deliberately excludes `doc` itself (so a nested `doc` is structurally impossible) and
 * `listItem` (which is only ever valid inside a `bulletList`/`orderedList`). */
const BLOCK_CONTENT = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'horizontalRule',
  'image',
] as const;
/** A list may only directly contain list items. */
const LIST_CONTENT = ['listItem'] as const;
/** A code block is plain text only — no marks, no nested blocks. */
const CODE_CONTENT = ['text'] as const;

/**
 * Node types a document may contain. `doc` must be the root (enforced in `validate.ts`);
 * `text` is the only node carrying a `text` string and `marks`, and is handled directly
 * in `validate.ts` rather than listed here.
 *
 * | Node             | Attrs                     | Content         | Why it is safe                                                          |
 * | ---------------- | -------------------------- | --------------- | ------------------------------------------------------------------------- |
 * | `doc`            | none                        | block           | Structural root only                                                      |
 * | `paragraph`      | none                        | inline          | Plain block, no attributes to abuse                                       |
 * | `heading`        | `level` ∈ {2,3,4}           | inline          | h1 reserved for the page title; enum-checked                              |
 * | `bulletList`     | none                        | listItem        | Structural only                                                           |
 * | `orderedList`    | `start` — bounded int       | listItem        | Numeric only, capped, cannot carry markup                                 |
 * | `listItem`       | none                        | block           | Structural only                                                           |
 * | `blockquote`     | none                        | block           | Structural only                                                           |
 * | `codeBlock`      | `language` — enum pattern   | text only       | Rendered into a `class` attribute; pattern blocks quotes/angle brackets   |
 * | `hardBreak`      | none                        | none (leaf)     | Renders to a bare `<br>`                                                  |
 * | `horizontalRule` | none                        | none (leaf)     | Renders to a bare `<hr>`                                                  |
 * | `image`          | `src`, `alt`, `title`       | none (leaf)     | `src` is `http`/`https`/site-relative only (`isSafeHttpUrl`); no `mailto` |
 */
export const NODE_ALLOW_LIST: Readonly<Record<string, NodeAllowSpec>> = Object.freeze({
  doc: { attrs: {}, content: BLOCK_CONTENT },
  paragraph: { attrs: {}, content: INLINE_CONTENT },
  heading: { attrs: { level: isHeadingLevel }, content: INLINE_CONTENT },
  bulletList: { attrs: {}, content: LIST_CONTENT },
  orderedList: { attrs: { start: nullable(isOrderedListStart) }, content: LIST_CONTENT },
  listItem: { attrs: {}, content: BLOCK_CONTENT },
  blockquote: { attrs: {}, content: BLOCK_CONTENT },
  codeBlock: { attrs: { language: nullable(isCodeLanguage) }, content: CODE_CONTENT },
  hardBreak: { attrs: {}, content: null },
  horizontalRule: { attrs: {}, content: null },
  image: {
    attrs: {
      src: isSafeHttpUrl,
      alt: nullable(isBoundedString(2000)),
      title: nullable(isBoundedString(2000)),
    },
    content: null,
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
 * | `link`      | `href`  | `http`/`https`/site-relative/`mailto` (`isSafeHref`); mailto query keys `subject`/`body` only |
 */
export const MARK_ALLOW_LIST: Readonly<Record<string, MarkAllowSpec>> = Object.freeze({
  bold: { attrs: {} },
  italic: { attrs: {} },
  underline: { attrs: {} },
  strike: { attrs: {} },
  code: { attrs: {} },
  link: { attrs: { href: isSafeHref } },
});

export const ALLOWED_NODE_TYPES: ReadonlySet<string> = new Set(Object.keys(NODE_ALLOW_LIST));
export const ALLOWED_MARK_TYPES: ReadonlySet<string> = new Set(Object.keys(MARK_ALLOW_LIST));
