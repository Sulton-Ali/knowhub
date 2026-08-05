const TTL_PATTERN =
  /^(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w)$/i;

/** Parses env TTL strings such as `15m` or `30d` into seconds for better-auth session config. */
export function parseDurationToSeconds(value: string): number {
  const match = TTL_PATTERN.exec(value.trim());
  if (!match?.[1] || !match[2]) {
    throw new Error(`Invalid duration: ${value}`);
  }

  const amount = Number.parseFloat(match[1]);
  const unit = match[2].toLowerCase();

  const multipliers: Record<string, number> = {
    s: 1,
    sec: 1,
    secs: 1,
    second: 1,
    seconds: 1,
    m: 60,
    min: 60,
    mins: 60,
    minute: 60,
    minutes: 60,
    h: 3600,
    hr: 3600,
    hrs: 3600,
    hour: 3600,
    hours: 3600,
    d: 86_400,
    day: 86_400,
    days: 86_400,
    w: 604_800,
    week: 604_800,
    weeks: 604_800,
  };

  const multiplier = multipliers[unit];
  if (multiplier === undefined) {
    throw new Error(`Invalid duration unit: ${unit}`);
  }

  return Math.round(amount * multiplier);
}
