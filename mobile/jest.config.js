// jest.config.js is CommonJS, loaded before any TypeScript/ESM transform runs.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const jestExpoPreset = require('jest-expo/jest-preset');

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  // `app/` is Expo Router route territory, scanned by the bundler for every file it
  // contains — restricting Jest's own test/module discovery to `src/` keeps the two
  // scanners from ever colliding again (see mobile/README.md).
  roots: ['<rootDir>/src'],
  // `jest-expo`'s own default only allows RN/Expo packages through the transform;
  // `better-auth` and its own dependency chain ship ESM-only (`.mjs`, no CJS build),
  // so `src/auth/client.test.ts` (which imports the real `better-auth/react` to test
  // `./client.ts`'s `authClientOptions` through an actual better-fetch instance) needs
  // them added to the allow-list too.
  transformIgnorePatterns: [
    '/node_modules/(?!(.pnpm|react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|@sentry/react-native|native-base|standard-navigation|better-auth|@better-auth|@better-fetch|better-call|nanostores|jose|defu|@noble))',
    '/node_modules/react-native-reanimated/plugin/',
    '/node_modules/@react-native/babel-preset/',
  ],
  // `jest-expo`'s own `transform` only maps `.js`/`.jsx`/`.ts`/`.tsx` — `better-auth`
  // and its dependency chain ship plain `.mjs`, which that pattern does not match at
  // all (not merely ignored — no transformer is registered for it), so Jest would try
  // to run raw ESM `import` syntax through Node's CommonJS loader. Reuses the exact
  // same `babel-jest` config the preset already uses for `.[jt]sx?` (merged in, not
  // replacing the preset's own entries — the asset/`.ts`/`.tsx` transforms still come
  // from `jestExpoPreset.transform`).
  transform: {
    ...jestExpoPreset.transform,
    '\\.mjs$': jestExpoPreset.transform['\\.[jt]sx?$'],
  },
};
