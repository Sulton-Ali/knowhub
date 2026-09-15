/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  // `app/` is Expo Router route territory, scanned by the bundler for every file it
  // contains — restricting Jest's own test/module discovery to `src/` keeps the two
  // scanners from ever colliding again (see mobile/README.md).
  roots: ['<rootDir>/src'],
};
