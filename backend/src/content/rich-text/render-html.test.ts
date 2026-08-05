import { describe, expect, it } from 'vitest';

import { renderRichTextToHtml } from './render-html';
import { validateRichText } from './validate';

describe('renderRichTextToHtml', () => {
  it('escapes text content, so literal markup in text never becomes a tag', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '<script>alert(1)</script> & "quoted" \'single\'' }],
        },
      ],
    });

    const html = renderRichTextToHtml(doc);

    expect(html).toBe(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quoted&quot; &#39;single&#39;</p>',
    );
    expect(html).not.toContain('<script>');
  });

  it('escapes attribute values (link href, image src/alt/title)', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: { src: 'https://cdn.knowhub.app/x.png?a="b"', alt: 'a "quoted" alt', title: null },
        },
      ],
    });

    const html = renderRichTextToHtml(doc);

    expect(html).toContain('src="https://cdn.knowhub.app/x.png?a=&quot;b&quot;"');
    expect(html).toContain('alt="a &quot;quoted&quot; alt"');
    expect(html).not.toContain('title=');
  });

  it('forces rel/target on links server-side, regardless of what the client sent', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'go',
              marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
            },
          ],
        },
      ],
    });

    const html = renderRichTextToHtml(doc);

    expect(html).toBe(
      '<p><a href="https://example.com" target="_blank" rel="noopener noreferrer nofollow">go</a></p>',
    );
  });

  it('round-trips the full allowed node set to well-formed HTML', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
            { type: 'hardBreak' },
            { type: 'text', text: 'italic', marks: [{ type: 'italic' }] },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }],
            },
          ],
        },
        {
          type: 'orderedList',
          attrs: { start: 5 },
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'b' }] }],
            },
          ],
        },
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'quoted' }] }],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'ts' },
          content: [{ type: 'text', text: 'const x = 1;' }],
        },
        { type: 'horizontalRule' },
      ],
    });

    const html = renderRichTextToHtml(doc);

    expect(html).toBe(
      '<h2>Title</h2>' +
        '<p><strong>bold</strong><br><em>italic</em></p>' +
        '<ul><li><p>a</p></li></ul>' +
        '<ol start="5"><li><p>b</p></li></ol>' +
        '<blockquote><p>quoted</p></blockquote>' +
        '<pre><code class="language-ts">const x = 1;</code></pre>' +
        '<hr>',
    );
  });

  it('nests multiple marks on the same text deterministically', () => {
    const doc = validateRichText({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'x', marks: [{ type: 'italic' }, { type: 'bold' }] }],
        },
      ],
    });

    expect(renderRichTextToHtml(doc)).toBe('<p><strong><em>x</em></strong></p>');
  });
});
