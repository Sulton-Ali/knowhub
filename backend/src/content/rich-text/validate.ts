/**
 * ProseMirror JSON validator — ADR-005 (`docs/03-ARCHITECTURE.md`).
 *
 * `validateRichText` is the only entry point. It walks the document once and either
 * returns a validated, typed tree, or throws `RichTextValidationError`
 * (`code: INVALID_RICH_TEXT`, `docs/05-API.md` § Error code catalogue). There is no
 * partial-accept path: a node, mark or attribute outside `allow-list.ts` aborts the whole
 * validation. Callers must not catch this error and substitute a stripped-down document —
 * that would silently defeat the allow-list.
 */
import { ErrorCode } from '@knowhub/contracts';

import { ALLOWED_MARK_TYPES, MARK_ALLOW_LIST, NODE_ALLOW_LIST } from './allow-list';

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

type WalkState = { nodeCount: number };

function fail(path: string, reason: string): never {
  throw new RichTextValidationError(path, reason);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateAttrs(
  rawAttrs: unknown,
  spec: Readonly<Record<string, (value: unknown) => boolean>>,
  path: string,
): Record<string, unknown> | undefined {
  if (rawAttrs !== undefined && !isPlainObject(rawAttrs)) {
    fail(path, 'ATTRS_MUST_BE_OBJECT');
  }
  const provided: Record<string, unknown> = isPlainObject(rawAttrs) ? rawAttrs : {};

  for (const key of Object.keys(provided)) {
    if (!(key in spec)) {
      fail(path, `ATTR_NOT_ALLOWED:${key}`);
    }
  }

  const validated: Record<string, unknown> = {};
  let hasAny = false;
  for (const [key, validator] of Object.entries(spec)) {
    const value = provided[key];
    if (!validator(value)) {
      fail(path, `ATTR_INVALID:${key}`);
    }
    if (value !== undefined) {
      validated[key] = value;
      hasAny = true;
    }
  }
  return hasAny ? validated : undefined;
}

function validateMarks(rawMarks: unknown, path: string): RichTextMark[] | undefined {
  if (rawMarks === undefined) {
    return undefined;
  }
  if (!Array.isArray(rawMarks)) {
    fail(path, 'MARKS_MUST_BE_ARRAY');
  }
  const marks: RichTextMark[] = [];
  rawMarks.forEach((rawMark, index) => {
    const markPath = `${path}.marks[${index}]`;
    if (!isPlainObject(rawMark)) {
      fail(markPath, 'MARK_MUST_BE_OBJECT');
    }
    const allowedKeys = new Set(['type', 'attrs']);
    for (const key of Object.keys(rawMark)) {
      if (!allowedKeys.has(key)) {
        fail(markPath, `UNEXPECTED_KEY:${key}`);
      }
    }
    const type = rawMark['type'];
    if (typeof type !== 'string' || !ALLOWED_MARK_TYPES.has(type)) {
      fail(markPath, `MARK_TYPE_NOT_ALLOWED:${String(type)}`);
    }
    const markSpec = MARK_ALLOW_LIST[type];
    if (!markSpec) {
      fail(markPath, `MARK_TYPE_NOT_ALLOWED:${type}`);
    }
    const attrs = validateAttrs(rawMark['attrs'], markSpec.attrs, markPath);
    marks.push(attrs ? { type, attrs } : { type });
  });
  return marks.length > 0 ? marks : undefined;
}

function validateTextNode(raw: Record<string, unknown>, path: string): RichTextNode {
  const allowedKeys = new Set(['type', 'text', 'marks']);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) {
      fail(path, `UNEXPECTED_KEY:${key}`);
    }
  }
  const text = raw['text'];
  if (typeof text !== 'string' || text.length === 0) {
    fail(path, 'TEXT_MUST_BE_NON_EMPTY_STRING');
  }
  const marks = validateMarks(raw['marks'], path);
  return marks ? { type: 'text', text, marks } : { type: 'text', text };
}

function validateNode(raw: unknown, depth: number, path: string, state: WalkState): RichTextNode {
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

  if (type === 'text') {
    return validateTextNode(raw, path);
  }

  const spec = NODE_ALLOW_LIST[type];
  if (!spec) {
    fail(path, `NODE_TYPE_NOT_ALLOWED:${type}`);
  }

  const allowedKeys = new Set(['type', 'attrs', 'content', 'marks']);
  for (const key of Object.keys(raw)) {
    if (!allowedKeys.has(key)) {
      fail(path, `UNEXPECTED_KEY:${key}`);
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
  if (rawContent !== undefined) {
    if (!Array.isArray(rawContent)) {
      fail(path, 'CONTENT_MUST_BE_ARRAY');
    }
    const children = rawContent.map((child, index) =>
      validateNode(child, depth + 1, `${path}.content[${index}]`, state),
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
  const state: WalkState = { nodeCount: 0 };
  const node = validateNode(input, 0, '$', state);
  return node as RichTextDocument;
}
