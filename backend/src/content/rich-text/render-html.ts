/**
 * Renders a **validated** ProseMirror document to HTML — ADR-005.
 *
 * This is the only place `body_html` is produced. It must only ever be called with the
 * output of `validateRichText`, never with raw client input — the type signature enforces
 * that at the call site. Every text and attribute value is escaped here; there is no
 * sanitiser downstream and none is needed, because nothing unescaped and nothing outside
 * the allow-list ever reaches this function.
 */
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
      // Unreachable for a validated document: validate.ts already rejected any other type.
      return inner;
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
      const level = typeof node.attrs?.['level'] === 'number' ? node.attrs['level'] : 2;
      return `<h${level}>${renderChildren(node)}</h${level}>`;
    }
    case 'bulletList':
      return `<ul>${renderChildren(node)}</ul>`;
    case 'orderedList': {
      const start = node.attrs?.['start'];
      const startAttr = typeof start === 'number' && start !== 1 ? ` start="${start}"` : '';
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
      // Unreachable for a validated document: validate.ts already rejected any other type.
      return '';
  }
}

/** Renders a validated ProseMirror document to HTML. Does not validate — call `validateRichText` first. */
export function renderRichTextToHtml(document: RichTextDocument): string {
  return renderChildren(document);
}
