/**
 * Extracts plain text from a **validated** ProseMirror document.
 *
 * Feeds `content_translations.body_text`, which the Meilisearch document builder consumes
 * in a later phase (`docs/04-DATA-MODEL.md` § Translations). Only ever call this with the
 * output of `validateRichText`.
 */
import type { RichTextDocument, RichTextNode } from './validate';

/** Block-level types get a line break after their content, so words in separate blocks
 * do not run together (`"Hello"` + `"World"` stays two lines, not `"HelloWorld"`). */
const BLOCK_NODE_TYPES = new Set([
  'paragraph',
  'heading',
  'listItem',
  'blockquote',
  'codeBlock',
  'horizontalRule',
]);

function walk(node: RichTextNode, parts: string[]): void {
  if (node.type === 'text') {
    parts.push(node.text ?? '');
    return;
  }
  for (const child of node.content ?? []) {
    walk(child, parts);
  }
  if (BLOCK_NODE_TYPES.has(node.type)) {
    parts.push('\n');
  }
}

/** Plain text, blocks separated by single newlines, leading/trailing whitespace trimmed. */
export function extractPlainText(document: RichTextDocument): string {
  const parts: string[] = [];
  walk(document, parts);
  return parts
    .join('')
    .replace(/\n{2,}/g, '\n')
    .trim();
}
