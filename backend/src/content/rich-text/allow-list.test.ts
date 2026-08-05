import { describe, expect, it } from 'vitest';

import {
  ALLOWED_MARK_TYPES,
  ALLOWED_NODE_TYPES,
  MARK_ALLOW_LIST,
  NODE_ALLOW_LIST,
} from './allow-list';

describe('allow-list', () => {
  it('lists the exact set of node types the module accepts', () => {
    expect(ALLOWED_NODE_TYPES).toEqual(
      new Set([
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
      ]),
    );
  });

  it('lists the exact set of mark types the module accepts', () => {
    expect(ALLOWED_MARK_TYPES).toEqual(
      new Set(['bold', 'italic', 'underline', 'strike', 'code', 'link']),
    );
  });

  it('validates heading level against the enum, not just "is a number"', () => {
    const { level } = NODE_ALLOW_LIST['heading']!.attrs;
    expect(level!(2)).toBe(true);
    expect(level!(3)).toBe(true);
    expect(level!(4)).toBe(true);
    expect(level!(1)).toBe(false);
    expect(level!(5)).toBe(false);
    expect(level!('2')).toBe(false);
  });

  it('rejects non-http(s) schemes for image src', () => {
    const { src } = NODE_ALLOW_LIST['image']!.attrs;
    expect(src!('https://cdn.knowhub.app/x.png')).toBe(true);
    expect(src!('/media/x.png')).toBe(true);
    expect(src!('javascript:alert(1)')).toBe(false);
    expect(src!('data:text/html,<script>alert(1)</script>')).toBe(false);
  });

  it('rejects non-http(s) schemes for link href', () => {
    const { href } = MARK_ALLOW_LIST['link']!.attrs;
    expect(href!('https://example.com')).toBe(true);
    expect(href!('javascript:alert(document.cookie)')).toBe(false);
  });

  it('rejects a code language outside the safe character set', () => {
    const { language } = NODE_ALLOW_LIST['codeBlock']!.attrs;
    expect(language!('typescript')).toBe(true);
    expect(language!(null)).toBe(true);
    expect(language!(undefined)).toBe(true);
    expect(language!('"><script>alert(1)</script>')).toBe(false);
  });
});
