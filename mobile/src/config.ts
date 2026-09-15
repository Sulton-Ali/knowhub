import Constants from 'expo-constants';

import type { KnowHubAppConfigExtra } from '../app.config';

/**
 * Typed read of `app.config.ts`'s `extra` block. See `app.config.ts` and
 * `mobile/README.md` for the simulator default vs. the physical-device LAN override.
 */
function readExtra(): KnowHubAppConfigExtra {
  const extra = Constants.expoConfig?.extra;
  if (!extra || typeof extra['apiUrl'] !== 'string') {
    throw new Error('app.config.ts did not provide extra.apiUrl');
  }
  return extra as KnowHubAppConfigExtra;
}

export const API_URL = readExtra().apiUrl;
