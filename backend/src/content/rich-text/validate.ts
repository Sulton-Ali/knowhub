/**
 * ProseMirror JSON validator — ADR-005 (`docs/03-ARCHITECTURE.md`).
 *
 * `validateRichText` is the only entry point. It walks the document once and either
 * returns a validated, typed tree, or throws `RichTextValidationError`
 * (`code: INVALID_RICH_TEXT`, `docs/05-API.md` § Error code catalogue). There is no
 * partial-accept path: a node, mark or attribute outside `allow-list.ts` aborts the whole
 * validation. Callers must not catch this error and substitute a stripped-down document —
 * that would silently defeat the allow-list.
 *
 * Every lookup keyed by a client-controlled string (`type`, an attribute name) goes
 * through an own-property-safe check — `Set.has` on `ALLOWED_NODE_TYPES`/
 * `ALLOWED_MARK_TYPES`, or `Object.hasOwn` — never `key in spec` or a raw `obj[key]`
 * index. A magic key like `constructor`, `__proto__` or `toString` must be rejected like
 * any other disallowed value, not silently accepted via the prototype chain.
 */
import { ErrorCode } from '@knowhub/contracts';

import {
  ALLOWED_MARK_TYPES,
  ALLOWED_NODE_TYPES,
  ATTR_INVALID,
  MARK_ALLOW_LIST,
  NODE_ALLOW_LIST,
  type AttrValidator,
} from './allow-list';
import { sanitizeForLog } from './log-safe';

export type RichTextMark = {
  type: string;
  attrs?: Record<string, unknown>;
};

export type RichTextNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RichTextNode[];
  marks?: RichTextMark[];
  text?: string;
};

export type RichTextDocument = RichTextNode & { type: 'doc' };

/** Depth of nested `content` arrays. Guards the stack against a maliciously deep payload. */
const MAX_DEPTH = 64;

/** Total nodes across the whole document. Guards against a maliciously wide payload. */
const MAX_NODES = 5000;

/** Characters in a single `text` node. */
const MAX_TEXT_LENGTH = 20_000;

/** Characters across every `text` node in the whole document. `escapeHtml` expands each
 * character up to ~5x, so this also bounds the worst-case size of the rendered HTML. */
const MAX_TOTAL_TEXT_LENGTH = 500_000;

/** Marks on a single `text` node. There are only 6 allowed mark types and duplicates are
 * rejected, so this is already generous headroom, not the sole line of defence. */
const MAX_MARKS_PER_TEXT_NODE = 10;

export class RichTextValidationError extends Error {
  override readonly name = 'RichTextValidationError';
  readonly code = ErrorCode.INVALID_RICH_TEXT;
  /** Dot/bracket path to the offending node, e.g. `$.content[2].content[0]`. */
  readonly path: string;
  /** Machine-readable reason, for logs and `details` — never shown to a user directly. */
  readonly reason: string;

  constructor(path: string, reason: string) {
    super(`Rich text rejected at ${path}: ${reason}`);
    this.path = path;
    this.reason = reason;
  }
}

type WalkState = { nodeCount: number; totalTextLength: number };

function fail(path: string, reason: string): never {
  throw new RichTextValidationError(path, reason);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateAttrs(
  rawAttrs: unknown,
  spec: Readonly<Record<string, AttrValidator>>,
  path: string,
): Record<string, unknown> | undefined {
  if (rawAttrs !== undefined && !isPlainObject(rawAttrs)) {
    fail(path, 'ATTRS_MUST_BE_OBJECT');
  }
  const provided: Record<string, unknown> = isPlainObject(rawAttrs) ? rawAttrs : {};

  // Object.keys only ever returns own enumerable keys, so this loop cannot be tricked by
  // an inherited property — but the membership check below must be equally strict.
  for (const key of Object.keys(provided)) {
    if (!Object.hasOwn(spec, key)) {
      fail(path, `ATTR_NOT_ALLOWED:${sanitizeForLog(key)}`);
    }
  }

  const validated: Record<string, unknown> = {};
  let hasAny = false;
  for (const [key, validator] of Object.entries(spec)) {
    // Read via Object.hasOwn rather than a raw `provided[key]` index, so an attribute
    // that is only present on Object.prototype (not on `provided` itself) is treated as
    // absent, not silently picked up.
    const value = Object.hasOwn(provided, key) ? provided[key] : undefined;
    const result = validator(value);
    if (result === ATTR_INVALID) {
      fail(path, `ATTR_INVALID:${key}`);
    }
    if (result !== undefined) {
      validated[key] = result;
      hasAny = true;
    }
  }
  return hasAny ? validated : undefined;
}

function validateMarks(
  rawMarks: unknown,
  path: string,
  state: WalkState,
): RichTextMark[] | undefined {
  if (rawMarks === undefined) {
    return undefined;
  }
  if (!Array.isArray(rawMarks)) {
    fail(path, 'MARKS_MUST_BE_ARRAY');
  }
  if (rawMarks.length > MAX_MARKS_PER_TEXT_NODE) {
    fail(path, 'TOO_MANY_MARKS');
  }
  state.nodeCount += rawMarks.length;
  if (state.nodeCount > MAX_NODES) {
    fail(path, 'DOCUMENT_TOO_LARGE');
  }

  const marks: RichTextMark[] = [];
  const seenTypes = new Set<string>();
  rawMarks.forEach((rawMark, index) => {
    const markPath = `${path}.marks[${index}]`;
    if (!isPlainObject(rawMark)) {
      fail(markPath, 'MARK_MUST_BE_OBJECT');
    }
    const allowedKeys = new Set(['type', 'attrs']);
    for (const key of Object.keys(rawMark)) {
      if (!allowedKeys.has(key)) {
        fail(markPath, `UNEXPECTED_KEY:${sanitizeForLog(key)}`);
      }
    }
    const type = rawMark['type'];
    if (typeof type !== 'string' || !ALLOWED_MARK_TYPES.has(type)) {
      fail(markPath, `MARK_TYPE_NOT_ALLOWED:${sanitizeForLog(type)}`);
    }
    if (seenTypes.has(type)) {
      fail(markPath, `DUPLICATE_MARK_TYPE:${sanitizeForLog(type)}`);
    }
    seenTypes.add(type);

    const markSpec = Object.hasOwn(MARK_ALLOW_LIST, type) ? MARK_ALLOW_LIST[type] : undefined;
    if (!markSpec) {
      fail(markPath, `MARK_TYPE_NOT_ALLOWED:${sanitizeForLog(type)}`);
    }
    const attrs = validateAttrs(rawMark['attrs'], markSpec.attrs, markPath);
    marks.push(attrs ? { type, attrs } : { type });
  });
  return marks.length > 0 ? marks : undefined;
}

function validateTextNode(
  raw: Record<string, unknown>,
  path: string,
  state: WalkState,
): RichTextNode {
  const allowedKeys = new Set(['type', 'text', 'marks']);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) {
      fail(path, `UNEXPECTED_KEY:${sanitizeForLog(key)}`);
    }
  }
  const text = raw['text'];
  if (typeof text !== 'string' || text.length === 0) {
    fail(path, 'TEXT_MUST_BE_NON_EMPTY_STRING');
  }
  if (text.length > MAX_TEXT_LENGTH) {
    fail(path, 'TEXT_TOO_LONG');
  }
  state.totalTextLength += text.length;
  if (state.totalTextLength > MAX_TOTAL_TEXT_LENGTH) {
    fail(path, 'DOCUMENT_TEXT_TOO_LARGE');
  }
  const marks = validateMarks(raw['marks'], path, state);
  return marks ? { type: 'text', text, marks } : { type: 'text', text };
}

function validateNode(
  raw: unknown,
  depth: number,
  path: string,
  state: WalkState,
  allowedChildTypes: readonly string[] | undefined,
): RichTextNode {
  if (depth > MAX_DEPTH) {
    fail(path, 'DOCUMENT_TOO_DEEP');
  }
  state.nodeCount += 1;
  if (state.nodeCount > MAX_NODES) {
    fail(path, 'DOCUMENT_TOO_LARGE');
  }
  if (!isPlainObject(raw)) {
    fail(path, 'NODE_MUST_BE_OBJECT');
  }

  const type = raw['type'];
  if (typeof type !== 'string') {
    fail(path, 'NODE_TYPE_MISSING');
  }

  // Content-model gate: is `type` even allowed as a child of the node that contains it?
  // `undefined` means "no restriction" — only true for the document root. This is what
  // keeps `doc` from being accepted anywhere but the root, and what stops a leaf node's
  // declared content from smuggling in text nowhere the renderer will show it.
  if (allowedChildTypes !== undefined && !allowedChildTypes.includes(type)) {
    fail(path, `NODE_NOT_ALLOWED_HERE:${sanitizeForLog(type)}`);
  }

  if (type === 'text') {
    return validateTextNode(raw, path, state);
  }

  // `ALLOWED_NODE_TYPES` is a real `Set`, built once from `Object.keys(NODE_ALLOW_LIST)` —
  // `.has()` cannot be fooled by a prototype-chain property the way `NODE_ALLOW_LIST[type]`
  // or `type in NODE_ALLOW_LIST` could be for `type` = 'constructor', '__proto__', etc.
  if (!ALLOWED_NODE_TYPES.has(type)) {
    fail(path, `NODE_TYPE_NOT_ALLOWED:${sanitizeForLog(type)}`);
  }
  const spec = Object.hasOwn(NODE_ALLOW_LIST, type) ? NODE_ALLOW_LIST[type] : undefined;
  if (!spec) {
    // Unreachable: ALLOWED_NODE_TYPES is derived from Object.keys(NODE_ALLOW_LIST), so any
    // type that passes the check above always has an own entry here.
    fail(path, `NODE_TYPE_NOT_ALLOWED:${sanitizeForLog(type)}`);
  }

  const allowedKeys = new Set(['type', 'attrs', 'content', 'marks']);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) {
      fail(path, `UNEXPECTED_KEY:${sanitizeForLog(key)}`);
    }
  }

  const attrs = validateAttrs(raw['attrs'], spec.attrs, path);

  // Only `text` nodes carry marks. A non-text node may send an empty `marks` array
  // (some editors emit one), but a populated one is rejected — it is not meaningful and
  // widens the surface we would otherwise have to reason about.
  const rawMarks = raw['marks'];
  if (rawMarks !== undefined) {
    if (!Array.isArray(rawMarks)) {
      fail(path, 'MARKS_MUST_BE_ARRAY');
    }
    if (rawMarks.length > 0) {
      fail(path, 'MARKS_NOT_ALLOWED_ON_NODE');
    }
  }

  const rawContent = raw['content'];
  let content: RichTextNode[] | undefined;
  // Captured in a local so the `readonly string[]` narrowing below survives into the
  // `.map()` closure — TS does not carry property narrowing (`spec.content`) into a
  // nested function.
  const childTypes = spec.content;
  if (childTypes === null) {
    if (rawContent !== undefined) {
      fail(path, 'CONTENT_NOT_ALLOWED');
    }
  } else if (rawContent !== undefined) {
    if (!Array.isArray(rawContent)) {
      fail(path, 'CONTENT_MUST_BE_ARRAY');
    }
    const children = rawContent.map((child, index) =>
      validateNode(child, depth + 1, `${path}.content[${index}]`, state, childTypes),
    );
    content = children.length > 0 ? children : undefined;
  }

  const node: RichTextNode = { type };
  if (attrs) {
    node.attrs = attrs;
  }
  if (content) {
    node.content = content;
  }
  return node;
}

/**
 * Validates a ProseMirror document against the allow-list and returns a freshly built,
 * typed tree containing only what was validated. Throws `RichTextValidationError` on the
 * first disallowed node, mark or attribute — never returns a cleaned-up version of a
 * rejected document.
 */
export function validateRichText(input: unknown): RichTextDocument {
  if (!isPlainObject(input) || input['type'] !== 'doc') {
    fail('$', 'ROOT_MUST_BE_DOC');
  }
  const state: WalkState = { nodeCount: 0, totalTextLength: 0 };
  const node = validateNode(input, 0, '$', state, undefined);
  return node as RichTextDocument;
}
