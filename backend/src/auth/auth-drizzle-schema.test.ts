import { describe, expect, it } from 'vitest';

import { authDrizzleSchema } from './auth-drizzle-schema';
import { authModelNames } from './auth-model-names';

describe('authDrizzleSchema', () => {
  it('exposes drizzle tables under keys matching better-auth modelName overrides', () => {
    for (const config of Object.values(authModelNames)) {
      expect(Object.hasOwn(authDrizzleSchema, config.modelName)).toBe(true);
    }
  });
});
