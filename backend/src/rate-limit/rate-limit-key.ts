/** Builds Redis storage keys — shared by `KnowHubThrottlerGuard`. */
export function buildRateLimitStorageKey(
  throttlerName: string,
  tracker: string,
  routePath: string,
): string {
  if (throttlerName === 'default') {
    return `${throttlerName}:${tracker}`;
  }
  return `${throttlerName}:${routePath}:${tracker}`;
}
