import { act, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

// `src/config.ts` reads `Constants.expoConfig.extra`, unpopulated under `jest-expo`
// (see `src/api/public.test.ts`'s identical comment) — and the real `WebView` needs the
// `RNCWebViewModule` native module, unavailable under Jest (see
// `VideoEmbedWebView.test.tsx`'s identical comment).
jest.mock('../config', () => ({ WEB_URL: 'http://localhost:4200' }));
jest.mock('react-native-webview', () => {
  const { View } = jest.requireActual('react-native');
  return { WebView: View };
});

import { PostBodyWebView } from './PostBodyWebView';
import { MAX_WEBVIEW_HEIGHT, MIN_WEBVIEW_HEIGHT } from '../content/clamp-webview-height';

describe('PostBodyWebView', () => {
  it('allows the initial baseUrl load through the WebView', async () => {
    await render(<PostBodyWebView bodyHtml="<p>hi</p>" />);
    const webview = screen.getByTestId('post-body-webview');

    const result = webview.props.onShouldStartLoadWithRequest({
      url: 'http://localhost:4200',
      navigationType: 'other',
    });

    expect(result).toBe(true);
  });

  it('opens an http(s) link externally via Linking.openURL and blocks the in-WebView navigation', async () => {
    const openURLSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await render(<PostBodyWebView bodyHtml="<p>hi</p>" />);
    const webview = screen.getByTestId('post-body-webview');

    const result = webview.props.onShouldStartLoadWithRequest({
      url: 'https://example.com/article',
      navigationType: 'click',
    });

    expect(openURLSpy).toHaveBeenCalledWith('https://example.com/article');
    expect(result).toBe(false);
  });

  it('opens a mailto: link externally too', async () => {
    const openURLSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await render(<PostBodyWebView bodyHtml="<p>hi</p>" />);
    const webview = screen.getByTestId('post-body-webview');

    const result = webview.props.onShouldStartLoadWithRequest({
      url: 'mailto:teacher@example.com',
      navigationType: 'click',
    });

    expect(openURLSpy).toHaveBeenCalledWith('mailto:teacher@example.com');
    expect(result).toBe(false);
  });

  it('starts at MIN_WEBVIEW_HEIGHT and clamps a reported height from onMessage', async () => {
    await render(<PostBodyWebView bodyHtml="<p>hi</p>" />);
    expect(screen.getByTestId('post-body-webview').props.style.height).toBe(MIN_WEBVIEW_HEIGHT);

    await act(() => {
      screen.getByTestId('post-body-webview').props.onMessage({ nativeEvent: { data: '450' } });
    });
    expect(screen.getByTestId('post-body-webview').props.style.height).toBe(450);

    await act(() => {
      screen
        .getByTestId('post-body-webview')
        .props.onMessage({ nativeEvent: { data: '999999999' } });
    });
    expect(screen.getByTestId('post-body-webview').props.style.height).toBe(MAX_WEBVIEW_HEIGHT);
  });
});
