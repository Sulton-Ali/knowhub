import { render, screen } from '@testing-library/react-native';

import { HighlightedText } from './HighlightedText';

describe('HighlightedText', () => {
  it('renders plain text when no highlight is given', async () => {
    await render(<HighlightedText text="Salom, dunyo!" />);

    expect(screen.getByText('Salom, dunyo!')).toBeTruthy();
  });

  it('renders the highlighted fragment, split into segments, when highlight is given', async () => {
    await render(<HighlightedText text="ignored" highlight="…<em>kitob</em>…" />);

    // The matched run (`kitob`) is its own nested `Text`, rendered bold — the plain
    // "…" segments on either side are separate nested `Text`s too.
    expect(screen.getByText('kitob')).toBeTruthy();
    expect(screen.getAllByText('…').length).toBe(2);
  });
});
