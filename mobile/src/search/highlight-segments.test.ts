import { parseHighlightSegments } from './highlight-segments';

describe('parseHighlightSegments', () => {
  it('splits one <em> match into plain/bold/plain segments', () => {
    expect(parseHighlightSegments('…<em>kitob</em>…')).toEqual([
      { text: '…', bold: false },
      { text: 'kitob', bold: true },
      { text: '…', bold: false },
    ]);
  });

  it('handles multiple matches and no leading/trailing text', () => {
    expect(parseHighlightSegments('<em>a</em> and <em>b</em>')).toEqual([
      { text: 'a', bold: true },
      { text: ' and ', bold: false },
      { text: 'b', bold: true },
    ]);
  });

  it('returns the whole string as one plain segment when there is no <em>', () => {
    expect(parseHighlightSegments('plain text')).toEqual([{ text: 'plain text', bold: false }]);
  });
});
