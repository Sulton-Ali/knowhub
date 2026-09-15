import { clampWebViewHeight, MAX_WEBVIEW_HEIGHT, MIN_WEBVIEW_HEIGHT } from './clamp-webview-height';

describe('clampWebViewHeight', () => {
  it('passes a normal height through unchanged', () => {
    expect(clampWebViewHeight('450')).toBe(450);
  });

  it('floors a NaN (unparseable) message at MIN_WEBVIEW_HEIGHT', () => {
    expect(clampWebViewHeight('not-a-number')).toBe(MIN_WEBVIEW_HEIGHT);
  });

  it('floors a negative height at MIN_WEBVIEW_HEIGHT', () => {
    expect(clampWebViewHeight('-100')).toBe(MIN_WEBVIEW_HEIGHT);
  });

  it('ceilings an implausibly huge height at MAX_WEBVIEW_HEIGHT', () => {
    expect(clampWebViewHeight('999999999')).toBe(MAX_WEBVIEW_HEIGHT);
  });
});
