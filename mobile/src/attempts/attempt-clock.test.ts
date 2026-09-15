import { attemptClockSkewMs, attemptRemainingMs, formatRemaining } from './attempt-clock';

const SERVER_TIME = '2026-08-04T10:00:00.000Z';
const DEADLINE = '2026-08-04T10:30:00.000Z';
const SERVER_NOW = Date.parse(SERVER_TIME);

describe('attemptClockSkewMs', () => {
  it('is zero when the device clock agrees with the server', () => {
    expect(attemptClockSkewMs(SERVER_TIME, SERVER_NOW)).toBe(0);
  });

  it('is positive when the device clock runs behind the server', () => {
    const sevenMinutesBehind = SERVER_NOW - 7 * 60_000;
    expect(attemptClockSkewMs(SERVER_TIME, sevenMinutesBehind)).toBe(7 * 60_000);
  });

  it('is negative when the device clock runs ahead of the server', () => {
    const threeMinutesAhead = SERVER_NOW + 3 * 60_000;
    expect(attemptClockSkewMs(SERVER_TIME, threeMinutesAhead)).toBe(-3 * 60_000);
  });

  it('falls back to zero for an unparseable server time', () => {
    expect(attemptClockSkewMs('not-a-date', SERVER_NOW)).toBe(0);
  });
});

describe('attemptRemainingMs', () => {
  it('shows the true remaining time on a device clock that runs behind the server', () => {
    const deviceNow = SERVER_NOW - 7 * 60_000;
    const skew = attemptClockSkewMs(SERVER_TIME, deviceNow);

    const remaining = attemptRemainingMs(DEADLINE, deviceNow + 5 * 60_000, skew);

    expect(remaining).toBe(25 * 60_000);
  });

  it('shows the true remaining time on a device clock that runs ahead of the server', () => {
    const deviceNow = SERVER_NOW + 11 * 60_000;
    const skew = attemptClockSkewMs(SERVER_TIME, deviceNow);

    const remaining = attemptRemainingMs(DEADLINE, deviceNow + 60_000, skew);

    expect(remaining).toBe(29 * 60_000);
  });

  it('is null for an untimed test', () => {
    expect(attemptRemainingMs(null, SERVER_NOW, 0)).toBeNull();
  });

  it('clamps at zero rather than going negative', () => {
    expect(attemptRemainingMs(DEADLINE, Date.parse(DEADLINE) + 90_000, 0)).toBe(0);
  });
});

describe('formatRemaining', () => {
  it('renders MM:SS under an hour', () => {
    expect(formatRemaining(5 * 60_000 + 9_000)).toBe('05:09');
  });

  it('renders H:MM:SS past an hour', () => {
    expect(formatRemaining(90 * 60_000)).toBe('1:30:00');
  });

  it('rounds up so the last whole second reads 00:01', () => {
    expect(formatRemaining(300)).toBe('00:01');
  });
});
