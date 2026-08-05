import { describe, expect, it } from 'vitest';

import {
  ALLOWED_MARK_TYPES,
  ALLOWED_NODE_TYPES,
  ATTR_INVALID,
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
    expect(level!(2)).toBe(2);
    expect(level!(3)).toBe(3);
    expect(level!(4)).toBe(4);
    expect(level!(1)).toBe(ATTR_INVALID);
    expect(level!(5)).toBe(ATTR_INVALID);
    expect(level!('2')).toBe(ATTR_INVALID);
  });

  it('rejects non-http(s) schemes for image src', () => {
    const { src } = NODE_ALLOW_LIST['image']!.attrs;
    expect(src!('https://cdn.knowhub.app/x.png')).toBe('https://cdn.knowhub.app/x.png');
    expect(src!('/media/x.png')).toBe('/media/x.png');
    expect(src!('javascript:alert(1)')).toBe(ATTR_INVALID);
    expect(src!('data:text/html,<script>alert(1)</script>')).toBe(ATTR_INVALID);
    expect(src!('mailto:teacher@example.com')).toBe(ATTR_INVALID);
    expect(src!('mailto:a@b.c?subject=Hi')).toBe(ATTR_INVALID);
  });

  it('accepts http(s) and mailto for link href; rejects other schemes', () => {
    const { href } = MARK_ALLOW_LIST['link']!.attrs;
    expect(href!('https://example.com')).toBe('https://example.com/');
    expect(href!('mailto:teacher@example.com')).toBe('mailto:teacher@example.com');
    expect(href!('mailto:a@b.c?subject=Hi')).toBe('mailto:a@b.c?subject=Hi');
    expect(href!('mailto:a@b.c?subject=')).toBe('mailto:a@b.c?subject=');
    expect(href!('mailto:a@b.c?body=')).toBe('mailto:a@b.c?body=');
    expect(href!('javascript:alert(document.cookie)')).toBe(ATTR_INVALID);
    expect(href!('data:text/html,<script>alert(1)</script>')).toBe(ATTR_INVALID);
    expect(href!('mailto:')).toBe(ATTR_INVALID);
    expect(href!('mailto:?')).toBe(ATTR_INVALID);
    expect(href!('mailto:?subject=Hi')).toBe(ATTR_INVALID);
    expect(href!('mailto:a@b.c?bcc=evil@x.com')).toBe(ATTR_INVALID);
    expect(href!('mailto:a@b.c?cc=evil@x.com')).toBe(ATTR_INVALID);
    expect(href!('mailto:a@b.c?subject=Hi&body=Hello')).toBe('mailto:a@b.c?subject=Hi&body=Hello');
  });

  it('rejects a code language outside the safe character set', () => {
    const { language } = NODE_ALLOW_LIST['codeBlock']!.attrs;
    expect(language!('typescript')).toBe('typescript');
    expect(language!(null)).toBe(null);
    expect(language!(undefined)).toBe(undefined);
    expect(language!('"><script>alert(1)</script>')).toBe(ATTR_INVALID);
  });

  // --- M5: isSafeHttpUrl must validate what image src actually emits -------------------
  describe('isSafeHttpUrl (image src, M5)', () => {
    const { src } = NODE_ALLOW_LIST['image']!.attrs;
    const check = src!;

    it('rejects a protocol-relative URL (a different host, disguised as relative)', () => {
      expect(check('//evil.example/track.gif')).toBe(ATTR_INVALID);
    });

    it('rejects a backslash-based host-confusion attempt', () => {
      expect(check('\\\\evil.example\\x.gif')).toBe(ATTR_INVALID);
      expect(check('/\\evil.example')).toBe(ATTR_INVALID);
    });

    it('rejects a URL carrying userinfo', () => {
      expect(check('https://user:pw@evil.example/')).toBe(ATTR_INVALID);
    });

    it('rejects a whitespace-only value', () => {
      expect(check('   ')).toBe(ATTR_INVALID);
    });

    it('normalises an accepted absolute URL and returns the normalised form', () => {
      expect(check('https://CDN.knowhub.app:443/x.png')).toBe('https://cdn.knowhub.app/x.png');
    });

    it('accepts a site-relative path unchanged', () => {
      expect(check('/media/x.png')).toBe('/media/x.png');
    });

    it('rejects a bare double-slash root (not a valid site-relative path)', () => {
      expect(check('//')).toBe(ATTR_INVALID);
    });

    it('rejects mailto on image src', () => {
      expect(check('mailto:teacher@example.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?subject=Hi')).toBe(ATTR_INVALID);
    });

    it('still rejects javascript and data schemes', () => {
      expect(check('javascript:alert(1)')).toBe(ATTR_INVALID);
      expect(check('data:text/html,evil')).toBe(ATTR_INVALID);
      expect(check('vbscript:msgbox(1)')).toBe(ATTR_INVALID);
      expect(check('file:///etc/passwd')).toBe(ATTR_INVALID);
    });
  });

  describe('isSafeHref (link href)', () => {
    const { href } = MARK_ALLOW_LIST['link']!.attrs;
    const check = href!;

    it('accepts mailto and normalises via the URL parser', () => {
      expect(check('mailto:teacher@example.com')).toBe('mailto:teacher@example.com');
      expect(check('mailto:a@b.c?subject=Hi')).toBe('mailto:a@b.c?subject=Hi');
      expect(check('mailto:a@b.c?subject=')).toBe('mailto:a@b.c?subject=');
      expect(check('mailto:a@b.c?body=')).toBe('mailto:a@b.c?body=');
    });

    it('rejects malformed or dangerous mailto values', () => {
      expect(check('mailto:')).toBe(ATTR_INVALID);
      expect(check('mailto:?')).toBe(ATTR_INVALID);
      expect(check('mailto:?subject=Hi')).toBe(ATTR_INVALID);
      expect(check('mailto:foo\u0000bar@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?bcc=evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?cc=evil@x.com')).toBe(ATTR_INVALID);
    });

    it('rejects semicolon-in-query mailto injection (bcc/cc via subject)', () => {
      expect(check('mailto:a@b.c?subject=Hi;bcc=evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?subject=Hi;cc=evil@x.com')).toBe(ATTR_INVALID);
    });

    it('rejects percent-encoded semicolons in mailto address and query values', () => {
      expect(check('mailto:a%3bbcc:evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a%3Bbcc:evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?subject=Hi%3bbcc=evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?subject=Hi%3Bbcc=evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?body=Hello%3bworld')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?subject=Hi&body=Hello')).toBe(
        'mailto:a@b.c?subject=Hi&body=Hello',
      );
    });

    it('rejects percent-encoded control characters in mailto query values', () => {
      expect(check('mailto:a@b.c?subject=line1%0abcc:evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?body=x%0d%0aBcc:evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a@b.c?subject=x%00y')).toBe(ATTR_INVALID);
    });

    it('rejects percent-encoded control characters in mailto address', () => {
      expect(check('mailto:a%0abcc:evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a%0d%0abcc:evil@x.com')).toBe(ATTR_INVALID);
      expect(check('mailto:a%00b@c.com')).toBe(ATTR_INVALID);
      expect(check('mailto:teacher@example.com')).toBe('mailto:teacher@example.com');
    });

    it('accepts mailto with subject and body query params', () => {
      expect(check('mailto:a@b.c?subject=Hi&body=Hello')).toBe(
        'mailto:a@b.c?subject=Hi&body=Hello',
      );
    });
  });
});
