import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Underline from '@tiptap/extension-underline';
import StarterKit from '@tiptap/starter-kit';
import { getSchema, type Extensions } from '@tiptap/core';

/**
 * Node and mark types accepted by ADR-005 (`backend/src/content/rich-text/allow-list.ts`).
 */
export const ALLOWED_PM_NODE_TYPES = new Set([
  'doc',
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'codeBlock',
  'hardBreak',
  'horizontalRule',
  'image',
  'text',
]);

export const ALLOWED_PM_MARK_TYPES = new Set([
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'link',
]);

/** ADR-005 attr keys — must match TipTap schema attr definitions (excluding internal defaults). */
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
  text: [],
};

export const ALLOWED_MARK_ATTR_KEYS: Readonly<Record<string, readonly string[]>> = {
  bold: [],
  italic: [],
  underline: [],
  strike: [],
  code: [],
  link: ['href'],
};

/** TipTap schema attrs removed by `stripRichTextJsonForAllowList` before API upsert. */
const TIPTAP_SCHEMA_ATTRS_STRIPPED_ON_EXPORT: Readonly<Record<string, readonly string[]>> = {
  orderedList: ['type'],
  link: ['target', 'rel', 'class', 'title'],
  image: ['width', 'height'],
};

export function buildKnowhubTiptapExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3, 4] },
      link: false,
      underline: false,
    }),
    Underline,
    Link.configure({
      openOnClick: false,
      autolink: true,
      defaultProtocol: 'https',
      protocols: ['http', 'https', 'mailto'],
    }),
    Image.configure({
      allowBase64: false,
      inline: false,
    }),
  ];
}

export type TipTapSchemaSnapshot = {
  nodes: string[];
  marks: string[];
  nodeAttrKeys: Record<string, string[]>;
  markAttrKeys: Record<string, string[]>;
  extensionNames: string[];
};

export function snapshotTiptapSchema(extensions: Extensions): TipTapSchemaSnapshot {
  const schema = getSchema(extensions);
  const nodes = Object.keys(schema.nodes).filter((name) => name !== 'text');
  const marks = Object.keys(schema.marks);
  const nodeAttrKeys: Record<string, string[]> = {};
  for (const name of Object.keys(schema.nodes)) {
    const spec = schema.nodes[name]?.spec as { attrs?: Record<string, unknown> };
    nodeAttrKeys[name] = spec?.attrs ? Object.keys(spec.attrs) : [];
  }
  const markAttrKeys: Record<string, string[]> = {};
  for (const name of marks) {
    const spec = schema.marks[name]?.spec as { attrs?: Record<string, unknown> };
    markAttrKeys[name] = spec?.attrs ? Object.keys(spec.attrs) : [];
  }
  const extensionNames = extensions.map((ext) => ext.name);
  return { nodes, marks, nodeAttrKeys, markAttrKeys, extensionNames };
}

export function assertExtensionsMatchAllowList(extensions: Extensions): void {
  const snapshot = snapshotTiptapSchema(extensions);
  const duplicateNames = snapshot.extensionNames.filter(
    (name, index) => snapshot.extensionNames.indexOf(name) !== index,
  );
  if (duplicateNames.length > 0) {
    throw new Error(`Duplicate TipTap extension names: ${duplicateNames.join(', ')}`);
  }

  for (const name of snapshot.nodes) {
    if (name === 'text') {
      continue;
    }
    if (!ALLOWED_PM_NODE_TYPES.has(name)) {
      throw new Error(`Disallowed TipTap node type configured: ${name}`);
    }
    const allowedAttrs = ALLOWED_NODE_ATTR_KEYS[name] ?? [];
    const stripped = TIPTAP_SCHEMA_ATTRS_STRIPPED_ON_EXPORT[name] ?? [];
    const actual = snapshot.nodeAttrKeys[name] ?? [];
    for (const key of actual) {
      if (!allowedAttrs.includes(key) && !stripped.includes(key)) {
        throw new Error(`Disallowed attr ${name}.${key} in TipTap schema`);
      }
    }
  }

  for (const name of snapshot.marks) {
    if (!ALLOWED_PM_MARK_TYPES.has(name)) {
      throw new Error(`Disallowed TipTap mark type configured: ${name}`);
    }
    const allowedAttrs = ALLOWED_MARK_ATTR_KEYS[name] ?? [];
    const stripped = TIPTAP_SCHEMA_ATTRS_STRIPPED_ON_EXPORT[name] ?? [];
    const actual = snapshot.markAttrKeys[name] ?? [];
    for (const key of actual) {
      if (!allowedAttrs.includes(key) && !stripped.includes(key)) {
        throw new Error(`Disallowed mark attr ${name}.${key} in TipTap schema`);
      }
    }
  }
}
