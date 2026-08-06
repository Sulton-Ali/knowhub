import { describe, expect, it } from 'vitest';

import {
  canReplaceTestPoolWithSelection,
  readPoolCacheFromStorage,
} from './assessment-test-editor-pool-guard';

describe('canReplaceTestPoolWithSelection', () => {
  it('blocks empty PUT on cold open without hydration', () => {
    expect(
      canReplaceTestPoolWithSelection({
        poolHydratedKnown: false,
        poolEverNonEmptySinceHydrated: false,
        selectedCount: 0,
      }),
    ).toBe(false);
  });

  it('allows save when at least one question is selected', () => {
    expect(
      canReplaceTestPoolWithSelection({
        poolHydratedKnown: false,
        poolEverNonEmptySinceHydrated: false,
        selectedCount: 2,
      }),
    ).toBe(true);
  });

  it('allows empty PUT after user cleared a hydrated non-empty pool', () => {
    expect(
      canReplaceTestPoolWithSelection({
        poolHydratedKnown: true,
        poolEverNonEmptySinceHydrated: true,
        selectedCount: 0,
      }),
    ).toBe(true);
  });

  it('blocks empty PUT when hydrated pool was already empty', () => {
    expect(
      canReplaceTestPoolWithSelection({
        poolHydratedKnown: true,
        poolEverNonEmptySinceHydrated: false,
        selectedCount: 0,
      }),
    ).toBe(false);
  });
});

describe('readPoolCacheFromStorage', () => {
  const prefix = 'knowhub:assessment-pool:';

  it('returns hasEntry false when key is missing', () => {
    const storage = { getItem: () => null };
    expect(readPoolCacheFromStorage(storage, 't1', prefix)).toEqual({
      ids: [],
      hasEntry: false,
    });
  });

  it('parses cached ids when key exists', () => {
    const storage = {
      getItem: (key: string) =>
        key === `${prefix}t1` ? JSON.stringify(['a', 'b']) : null,
    };
    expect(readPoolCacheFromStorage(storage, 't1', prefix)).toEqual({
      ids: ['a', 'b'],
      hasEntry: true,
    });
  });
});
