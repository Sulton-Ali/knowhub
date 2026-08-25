import { describe, expect, it } from 'vitest';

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
  it('shows the true remaining time on a device clock that is minutes behind', () => {
    const deviceNow = SERVER_NOW - 7 * 60_000;
    const skew = attemptClockSkewMs(SERVER_TIME, deviceNow);

    // Five real minutes later the device still reads 5 minutes on from its own wrong start.
    const remaining = attemptRemainingMs(DEADLINE, deviceNow + 5 * 60_000, skew);

    expect(remaining).toBe(25 * 60_000);
  });

  it('shows the true remaining time on a device clock that is minutes ahead', () => {
    const deviceNow = SERVER_NOW + 11 * 60_000;
    const skew = attemptClockSkewMs(SERVER_TIME, deviceNow);

    const remaining = attemptRemainingMs(DEADLINE, deviceNow + 60_000, skew);

    expect(remaining).toBe(29 * 60_000);
  });

  it('would be wrong by the skew if the raw device clock were used', () => {
    // Pins that the correction is doing work: same instant, no skew applied.
    const deviceNow = SERVER_NOW - 7 * 60_000;
    expect(attemptRemainingMs(DEADLINE, deviceNow, 0)).toBe(37 * 60_000);
    expect(
      attemptRemainingMs(DEADLINE, deviceNow, attemptClockSkewMs(SERVER_TIME, deviceNow)),
    ).toBe(30 * 60_000);
  });

  it('clamps at zero rather than going negative', () => {
    expect(attemptRemainingMs(DEADLINE, Date.parse(DEADLINE) + 90_000, 0)).toBe(0);
  });

  it('returns null for an untimed attempt', () => {
    expect(attemptRemainingMs(null, SERVER_NOW, 0)).toBeNull();
  });

  it('returns null for an unparseable deadline', () => {
    expect(attemptRemainingMs('nonsense', SERVER_NOW, 0)).toBeNull();
  });
});

describe('formatRemaining', () => {
  it('formats under an hour as MM:SS', () => {
    expect(formatRemaining(30 * 60_000)).toBe('30:00');
    expect(formatRemaining(65_000)).toBe('01:05');
  });

  it('formats an hour or more as H:MM:SS', () => {
    expect(formatRemaining(3_600_000)).toBe('1:00:00');
    expect(formatRemaining(3_661_000)).toBe('1:01:01');
  });

  it('rounds up so the final second is visible and zero means zero', () => {
    expect(formatRemaining(1)).toBe('00:01');
    expect(formatRemaining(0)).toBe('00:00');
    expect(formatRemaining(-5_000)).toBe('00:00');
  });
});
