import { decidePostBodyNavigation } from './post-body-navigation-policy';

const BASE_URL = 'http://localhost:4200';

describe('decidePostBodyNavigation', () => {
  it('allows the initial about:blank load', () => {
    expect(decidePostBodyNavigation('about:blank', BASE_URL)).toEqual({ type: 'allow' });
  });

  it('allows the initial baseUrl load, with or without a trailing slash', () => {
    expect(decidePostBodyNavigation(BASE_URL, BASE_URL)).toEqual({ type: 'allow' });
    expect(decidePostBodyNavigation(`${BASE_URL}/`, BASE_URL)).toEqual({ type: 'allow' });
  });

  it('opens an http(s) link externally and blocks the in-WebView navigation', () => {
    expect(decidePostBodyNavigation('https://example.com/article', BASE_URL)).toEqual({
      type: 'open-external',
      url: 'https://example.com/article',
    });
    expect(decidePostBodyNavigation('http://example.com/article', BASE_URL)).toEqual({
      type: 'open-external',
      url: 'http://example.com/article',
    });
  });

  it('opens a mailto: link externally', () => {
    expect(decidePostBodyNavigation('mailto:teacher@example.com', BASE_URL)).toEqual({
      type: 'open-external',
      url: 'mailto:teacher@example.com',
    });
  });

  it('blocks any other scheme outright', () => {
    expect(decidePostBodyNavigation('tel:+998901234567', BASE_URL)).toEqual({ type: 'block' });
    expect(decidePostBodyNavigation('javascript:alert(1)', BASE_URL)).toEqual({ type: 'block' });
  });
});
