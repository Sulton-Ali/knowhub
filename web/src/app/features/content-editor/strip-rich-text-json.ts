import type { ProseMirrorJson } from '@knowhub/contracts';

/**
 * ADR-005 attr keys per node/mark (`backend/src/content/rich-text/allow-list.ts`).
 * Output JSON must contain only these keys on attrs objects.
 */
export const ALLOWED_NODE_ATTR_KEYS: Readonly<Record<string, readonly string[]>> = {
  doc: [],
  paragraph: [],
  heading: ['level'],
  bulletList: [],
  orderedList: ['start'],
  listItem: [],
  blockquote: [],
  codeBlock: ['language'],
  hardBreak: [],
  horizontalRule: [],
  image: ['src', 'alt', 'title'],
};

export const ALLOWED_MARK_ATTR_KEYS: Readonly<Record<string, readonly string[]>> = {
  bold: [],
  italic: [],
  underline: [],
  strike: [],
  code: [],
  link: ['href'],
};

const ALLOWED_HEADING_LEVELS = new Set([2, 3, 4]);

type JsonNode = {
  type?: unknown;
  attrs?: unknown;
  content?: unknown;
  marks?: unknown;
  text?: unknown;
};

function pickAttrs(
  raw: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> | undefined {
  if (!allowedKeys.length || typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const source = raw as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      const value = source[key];
      if (value !== undefined && value !== null) {
        picked[key] = value;
      }
    }
  }
  return Object.keys(picked).length > 0 ? picked : undefined;
}

function stripMark(raw: unknown): JsonNode | null {
  if (typeof raw !== 'object' || raw === null || typeof (raw as JsonNode).type !== 'string') {
    return null;
  }
  const mark = raw as JsonNode;
  const type = mark.type as string;
  const allowed = ALLOWED_MARK_ATTR_KEYS[type];
  if (allowed === undefined) {
    return null;
  }
  const attrs = pickAttrs(mark.attrs, allowed);
  return attrs === undefined ? { type } : { type, attrs };
}

function stripNode(raw: unknown): JsonNode | null {
  if (typeof raw !== 'object' || raw === null || typeof (raw as JsonNode).type !== 'string') {
    return null;
  }
  const node = raw as JsonNode;
  const type = node.type as string;

  if (type === 'text') {
    if (typeof node.text !== 'string') {
      return null;
    }
    const marksRaw = Array.isArray(node.marks) ? node.marks : [];
    const marks = marksRaw.map(stripMark).filter((mark): mark is JsonNode => mark !== null);
    return marks.length > 0
      ? { type: 'text', text: node.text, marks }
      : { type: 'text', text: node.text };
  }

  const allowedAttrs = ALLOWED_NODE_ATTR_KEYS[type];
  if (allowedAttrs === undefined) {
    return null;
  }

  let attrs = pickAttrs(node.attrs, allowedAttrs);
  if (type === 'heading' && attrs?.['level'] !== undefined) {
    const level = attrs['level'];
    if (typeof level !== 'number' || !ALLOWED_HEADING_LEVELS.has(level)) {
      attrs = undefined;
    }
  }

  const contentRaw = node.content;
  const content = Array.isArray(contentRaw)
    ? contentRaw.map(stripNode).filter((child): child is JsonNode => child !== null)
    : undefined;

  const base: JsonNode = { type };
  if (attrs !== undefined) {
    base.attrs = attrs;
  }
  if (content !== undefined && content.length > 0) {
    base.content = content;
  }
  return base;
}

/** Strip TipTap `getJSON()` output to attrs allowed by ADR-005 before API upsert. */
export function stripRichTextJsonForAllowList(input: ProseMirrorJson): ProseMirrorJson {
  const stripped = stripNode(input);
  if (stripped === null || stripped.type !== 'doc') {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }
  return stripped as ProseMirrorJson;
}
