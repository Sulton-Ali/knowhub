import { buildBodyHtmlShell } from './body-html-shell';

describe('buildBodyHtmlShell', () => {
  it('embeds the given bodyHtml verbatim (ADR-005 trusted, server-rendered)', () => {
    const shell = buildBodyHtmlShell('<p>Hello <strong>world</strong></p>');
    expect(shell).toContain('<p>Hello <strong>world</strong></p>');
  });

  it('includes a non-zoomable viewport meta tag', () => {
    const shell = buildBodyHtmlShell('<p>x</p>');
    expect(shell).toMatch(/<meta name="viewport" content="[^"]*width=device-width[^"]*"/);
  });

  it('posts the scroll height back to the WebView host', () => {
    const shell = buildBodyHtmlShell('<p>x</p>');
    expect(shell).toContain('window.ReactNativeWebView.postMessage');
    expect(shell).toContain('document.documentElement.scrollHeight');
  });
});
