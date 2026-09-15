// SDK 57 Expo Router app. `jsxImportSource: 'nativewind'` plus the `nativewind/babel`
// preset wires Tailwind class-name props (`className`) on RN components — see
// https://www.nativewind.dev (NativeWind 4.2, Tailwind v3 engine, pinned in
// docs/02-TECH-STACK.md § Mobile).
module.exports = function (api) {
  api.cache(true);
  return {
    presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }], 'nativewind/babel'],
  };
};
