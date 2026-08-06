import { describe, expect, it } from 'vitest';

import { stripRichTextJsonForAllowList } from './strip-rich-text-json';

describe('stripRichTextJsonForAllowList', () => {
  it('keeps only href on link marks', () => {
    const input = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'x',
              marks: [
                {
                  type: 'link',
                  attrs: {
                    href: 'https://example.com',
                    target: '_blank',
                    rel: 'noopener',
                    class: 'x',
                    title: 't',
                  },
                },
              ],
            },
          ],
        },
      ],
    };

    const out = stripRichTextJsonForAllowList(input) as {
      content?: { content?: { marks?: { attrs?: Record<string, unknown> }[] }[] }[];
    };
    const marks = out.content?.[0]?.content?.[0]?.marks;
    expect(marks?.[0]?.attrs).toEqual({ href: 'https://example.com' });
  });

  it('keeps only src, alt, and title on image nodes', () => {
    const input = {
      type: 'doc',
      content: [
        {
          type: 'image',
          attrs: {
            src: '/media/abc',
            alt: 'a',
            title: 't',
            width: 100,
            height: 200,
          },
        },
      ],
    };

    const out = stripRichTextJsonForAllowList(input) as {
      content?: { attrs?: Record<string, unknown> }[];
    };
    const image = out.content?.[0];
    expect(image).toBeDefined();
    expect(image!.attrs).toEqual({
      src: '/media/abc',
      alt: 'a',
      title: 't',
    });
  });

  it('drops orderedList type attr and keeps start when present', () => {
    const input = {
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: { type: '1', start: 3 },
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'n' }] }],
            },
          ],
        },
      ],
    };

    const out = stripRichTextJsonForAllowList(input) as {
      content?: { attrs?: Record<string, unknown> }[];
    };
    const list = out.content?.[0];
    expect(list).toBeDefined();
    expect(list!.attrs).toEqual({ start: 3 });
    expect(list!.attrs?.['type']).toBeUndefined();
  });
});
