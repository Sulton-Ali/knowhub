import { describe, expect, it } from 'vitest';

import { ALLOWED_MARK_TYPES, ALLOWED_NODE_TYPES } from './allow-list';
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

  it('escapes attribute values (image alt/title); a raw quote in src cannot break out of the attribute', () => {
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

    // The URL is normalised at validation time (M5) — the `"` is percent-encoded by the
    // URL parser itself, before it ever reaches the HTML attribute.
    expect(html).toContain('src="https://cdn.knowhub.app/x.png?a=%22b%22"');
    expect(html).toContain('alt="a &quot;quoted&quot; alt"');
    expect(html).not.toContain('title=');
    // Whichever layer did the work, no raw `"` reaches the rendered attribute value.
    expect(html).not.toMatch(/src="[^"]*"[^ >]/);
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

    // `https://example.com` normalises to `https://example.com/` (M5) — the string
    // rendered is the string that was actually checked.
    expect(html).toBe(
      '<p><a href="https://example.com/" target="_blank" rel="noopener noreferrer nofollow">go</a></p>',
    );
  });

  // --- M5: the rendered output must reflect the normalised, checked URL -----------------
  describe('URL rendering (M5)', () => {
    it('renders a site-relative image src unchanged', () => {
      const doc = validateRichText({
        type: 'doc',
        content: [{ type: 'image', attrs: { src: '/media/photo.png' } }],
      });
      expect(renderRichTextToHtml(doc)).toBe('<img src="/media/photo.png">');
    });

    it('renders an absolute link href in its normalised form, not the raw client string', () => {
      const doc = validateRichText({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'go',
                marks: [{ type: 'link', attrs: { href: 'https://CDN.knowhub.app:443/x' } }],
              },
            ],
          },
        ],
      });
      const html = renderRichTextToHtml(doc);
      expect(html).toContain('href="https://cdn.knowhub.app/x"');
    });

    it('rejects (at validation, before rendering) a protocol-relative href', () => {
      const doc = {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'go',
                marks: [{ type: 'link', attrs: { href: '//evil.example/track.gif' } }],
              },
            ],
          },
        ],
      };
      expect(() => validateRichText(doc)).toThrow();
    });

    it('rejects (at validation, before rendering) an href carrying userinfo', () => {
      const doc = {
        type: 'doc',
        content: [{ type: 'image', attrs: { src: 'https://user:pw@evil.example/x.png' } }],
      };
      expect(() => validateRichText(doc)).toThrow();
    });
  });

  it('has a renderer for every allowed node and mark type (M4)', () => {
    // A missing renderer case falls through the `default: throw` branch, turning an
    // allow-list addition without a renderer case into a test failure, not silently
    // dropped HTML.
    for (const type of ALLOWED_NODE_TYPES) {
      if (type === 'doc') {
        continue;
      }
      // `listItem` and `hardBreak` are not valid directly under `doc` (M3 content model —
      // `listItem` only inside a list, `hardBreak` only inside inline content) — wrap
      // them so their renderer case is still exercised.
      const minimal =
        type === 'heading'
          ? { type, attrs: { level: 2 } }
          : type === 'image'
            ? { type, attrs: { src: 'https://cdn.knowhub.app/x.png' } }
            : type === 'listItem'
              ? { type: 'bulletList', content: [{ type: 'listItem', content: [] }] }
              : type === 'hardBreak'
                ? { type: 'paragraph', content: [{ type: 'hardBreak' }] }
                : { type };
      const doc = validateRichText({ type: 'doc', content: [minimal] });
      expect(() => renderRichTextToHtml(doc)).not.toThrow();
    }

    for (const type of ALLOWED_MARK_TYPES) {
      const attrs = type === 'link' ? { href: 'https://example.com' } : undefined;
      const doc = validateRichText({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'x', marks: [attrs ? { type, attrs } : { type }] }],
          },
        ],
      });
      expect(() => renderRichTextToHtml(doc)).not.toThrow();
    }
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
