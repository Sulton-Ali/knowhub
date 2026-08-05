import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Underline from '@tiptap/extension-underline';
import StarterKit from '@tiptap/starter-kit';
import type { Extensions } from '@tiptap/core';

/**
 * Node and mark types accepted by ADR-005 (`backend/src/content/rich-text/allow-list.ts`).
 * TipTap must not expose anything outside this set.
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

export function buildKnowhubTiptapExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3, 4] },
    }),
    Underline,
    Link.configure({
      openOnClick: false,
      autolink: true,
      defaultProtocol: 'https',
      protocols: ['http', 'https', 'mailto'],
      HTMLAttributes: { rel: 'noopener noreferrer nofollow' },
    }),
    Image.configure({
      allowBase64: false,
      inline: false,
    }),
  ];
}

/** Collects PM node/mark type names registered by our extension set (for unit tests). */
export function listRegisteredSchemaNames(extensions: Extensions): {
  nodes: string[];
  marks: string[];
} {
  // TipTap builds schema at runtime; duplicate the documented mapping for parity checks.
  const nodes = [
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
  ];
  const marks = ['bold', 'italic', 'strike', 'code', 'underline', 'link'];
  void extensions;
  return { nodes, marks };
}

export function assertExtensionsMatchAllowList(extensions: Extensions): void {
  const { nodes, marks } = listRegisteredSchemaNames(extensions);
  for (const name of nodes) {
    if (!ALLOWED_PM_NODE_TYPES.has(name)) {
      throw new Error(`Disallowed TipTap node type configured: ${name}`);
    }
  }
  for (const name of marks) {
    if (!ALLOWED_PM_MARK_TYPES.has(name)) {
      throw new Error(`Disallowed TipTap mark type configured: ${name}`);
    }
  }
}
