/**
 * Renders a **validated** ProseMirror document to HTML — ADR-005.
 *
 * This is the only place `body_html` is produced. It must only ever be called with the
 * output of `validateRichText`, never with raw client input. Every text and attribute
 * value is escaped here; there is no sanitiser downstream and none is needed, because
 * nothing unescaped and nothing outside the allow-list ever reaches this function.
 *
 * Both switches below (`renderNode`, `wrapMark`) throw on an unhandled type rather than
 * silently dropping content. For a validated document this is unreachable — but it turns
 * "someone added a node/mark to the allow-list and forgot the renderer case" into a loud
 * failure instead of quietly-missing HTML.
 */
import { ALLOWED_HEADING_LEVELS, MAX_ORDERED_LIST_START } from './allow-list';
import { sanitizeForLog } from './log-safe';
import type { RichTextDocument, RichTextMark, RichTextNode } from './validate';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Attribute values go through the same escaping as text — both land inside HTML. */
const escapeAttr = escapeHtml;

function renderChildren(node: RichTextNode): string {
  return (node.content ?? []).map(renderNode).join('');
}

/** Outermost-first: a link wraps everything else; inline `code` sits innermost. */
const MARK_RENDER_ORDER = ['link', 'bold', 'italic', 'underline', 'strike', 'code'] as const;

function wrapMark(mark: RichTextMark, inner: string): string {
  switch (mark.type) {
    case 'bold':
      return `<strong>${inner}</strong>`;
    case 'italic':
      return `<em>${inner}</em>`;
    case 'underline':
      return `<u>${inner}</u>`;
    case 'strike':
      return `<s>${inner}</s>`;
    case 'code':
      return `<code>${inner}</code>`;
    case 'link': {
      const href = mark.attrs?.['href'];
      // rel/target are fixed server-side — never read from the client-supplied mark.
      return `<a href="${escapeAttr(String(href))}" target="_blank" rel="noopener noreferrer nofollow">${inner}</a>`;
    }
    default:
      throw new Error(`Unhandled mark type in renderer: ${sanitizeForLog(mark.type)}`);
  }
}

function renderTextNode(node: RichTextNode): string {
  const text = node.text ?? '';
  let html = escapeHtml(text);
  if (!node.marks || node.marks.length === 0) {
    return html;
  }
  const byType = new Map(node.marks.map((mark) => [mark.type, mark]));
  for (let i = MARK_RENDER_ORDER.length - 1; i >= 0; i -= 1) {
    const markType = MARK_RENDER_ORDER[i];
    const mark = markType ? byType.get(markType) : undefined;
    if (mark) {
      html = wrapMark(mark, html);
    }
  }
  return html;
}

function renderNode(node: RichTextNode): string {
  switch (node.type) {
    case 'text':
      return renderTextNode(node);
    case 'paragraph':
      return `<p>${renderChildren(node)}</p>`;
    case 'heading': {
      // Re-asserts the same {2,3,4} enum the validator already enforced — belt and
      // suspenders, not the primary control. `level` is a JS number here, so it cannot
      // itself stringify to `<`/`"`, but a stray value should still fall back safely
      // rather than emit an arbitrary tag name.
      const rawLevel = node.attrs?.['level'];
      const level =
        typeof rawLevel === 'number' && ALLOWED_HEADING_LEVELS.has(rawLevel) ? rawLevel : 2;
      return `<h${level}>${renderChildren(node)}</h${level}>`;
    }
    case 'bulletList':
      return `<ul>${renderChildren(node)}</ul>`;
    case 'orderedList': {
      const rawStart = node.attrs?.['start'];
      const start =
        typeof rawStart === 'number' &&
        Number.isInteger(rawStart) &&
        rawStart >= 1 &&
        rawStart <= MAX_ORDERED_LIST_START
          ? rawStart
          : undefined;
      const startAttr = start !== undefined && start !== 1 ? ` start="${start}"` : '';
      return `<ol${startAttr}>${renderChildren(node)}</ol>`;
    }
    case 'listItem':
      return `<li>${renderChildren(node)}</li>`;
    case 'blockquote':
      return `<blockquote>${renderChildren(node)}</blockquote>`;
    case 'codeBlock': {
      const language = node.attrs?.['language'];
      const classAttr =
        typeof language === 'string' ? ` class="language-${escapeAttr(language)}"` : '';
      return `<pre><code${classAttr}>${renderChildren(node)}</code></pre>`;
    }
    case 'hardBreak':
      return '<br>';
    case 'horizontalRule':
      return '<hr>';
    case 'image': {
      const src = node.attrs?.['src'];
      const alt = node.attrs?.['alt'];
      const title = node.attrs?.['title'];
      const altAttr = typeof alt === 'string' ? ` alt="${escapeAttr(alt)}"` : '';
      const titleAttr = typeof title === 'string' ? ` title="${escapeAttr(title)}"` : '';
      return `<img src="${escapeAttr(String(src))}"${altAttr}${titleAttr}>`;
    }
    default:
      throw new Error(`Unhandled node type in renderer: ${sanitizeForLog(node.type)}`);
  }
}

/** Renders a validated ProseMirror document to HTML. Does not validate — call `validateRichText` first. */
export function renderRichTextToHtml(document: RichTextDocument): string {
  return renderChildren(document);
}
