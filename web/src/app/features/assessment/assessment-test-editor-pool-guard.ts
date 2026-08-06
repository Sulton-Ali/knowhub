/** Whether PUT …/questions may run with an empty questionIds list. */
export function canReplaceTestPoolWithSelection(params: {
  poolHydratedKnown: boolean;
  poolEverNonEmptySinceHydrated: boolean;
  selectedCount: number;
}): boolean {
  if (params.selectedCount > 0) {
    return true;
  }
  if (!params.poolHydratedKnown) {
    return false;
  }
  return params.poolEverNonEmptySinceHydrated;
}

export type PoolCacheRead = {
  ids: string[];
  hasEntry: boolean;
};

export function readPoolCacheFromStorage(
  storage: Pick<Storage, 'getItem'>,
  testId: string,
  keyPrefix: string,
): PoolCacheRead {
  const raw = storage.getItem(`${keyPrefix}${testId}`);
  if (raw === null) {
    return { ids: [], hasEntry: false };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    const ids = Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
    return { ids, hasEntry: true };
  } catch {
    return { ids: [], hasEntry: true };
  }
}
