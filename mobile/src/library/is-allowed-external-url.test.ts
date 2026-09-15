import { isAllowedExternalUrl } from './is-allowed-external-url';

describe('isAllowedExternalUrl', () => {
  it.each(['https://example.com/book', 'http://example.com/book', 'mailto:teacher@example.com'])(
    'allows %s',
    (url) => {
      expect(isAllowedExternalUrl(url)).toBe(true);
    },
  );

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'intent://example.com#Intent;scheme=http;end',
    'data:text/html,<script>alert(1)</script>',
  ])('blocks %s', (url) => {
    expect(isAllowedExternalUrl(url)).toBe(false);
  });
});
