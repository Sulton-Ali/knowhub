// Metro config for the pnpm monorepo. `mobile/` is a workspace package, so Metro must
// watch (and resolve modules under) the whole repo, not just `mobile/`, to pick up
// `@knowhub/i18n` (and any other `@knowhub/*` package) — pnpm links workspace packages
// in as symlinks (docs/02-TECH-STACK.md § Mobile; docs/07-DEVOPS.md monorepo notes).
//
// Deliberately NOT setting `config.resolver.nodeModulesPaths`: that option *replaces*
// Metro's default node_modules search (which walks up from each file's own,
// symlink-resolved directory) with a fixed list. pnpm's install layout is a nested
// content-addressable store (`node_modules/.pnpm/<pkg>@<version>/node_modules/...`), so a
// package's own dependencies live next to *it*, not at the repo root — overriding
// `nodeModulesPaths` breaks exactly that resolution.

/* eslint-disable @typescript-eslint/no-require-imports -- Metro loads this file directly as CommonJS, before any transform runs. */
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('node:path');
const fs = require('node:fs');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
// Explicit even though Metro >=0.81 (bundled with SDK 50+) defaults this on — pnpm's
// entire install layout is symlinks, so leaving it implicit is one upgrade away from a
// silent break.
config.resolver.unstable_enableSymlinks = true;

// Metro's default resolver does not reliably follow a *second* symlink hop: NativeWind
// re-exports `nativewind/jsx-runtime` as `module.exports = require("react-native-css-interop/jsx-runtime")`
// (see `node_modules/nativewind/jsx-runtime/index.js`). Resolving `nativewind/jsx-runtime`
// itself works (Metro follows that one symlink into pnpm's `.pnpm/<pkg>@<version>/` store),
// but resolving react-native-css-interop *from inside* that already-resolved file fails
// with `Unable to resolve module react-native-css-interop/jsx-runtime` — reproduced with
// `expo export --platform android`, confirmed as Metro-specific because plain Node
// (`require.resolve('react-native-css-interop/jsx-runtime', { paths: [...] })`, run from
// this same node_modules tree) resolves it correctly. This narrow fallback only engages
// when Metro's own resolver throws, and only retries via Node's real resolution algorithm
// from the failing file's realpath — it does not change how anything else resolves.
const nodeModule = require('node:module');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  try {
    return context.resolveRequest(context, moduleName, platform);
  } catch (error) {
    // Only retry bare package (sub-path) specifiers that Metro's own resolver rejected —
    // never a relative import, and never a Node builtin (`console`, `path`, ...), which
    // Metro is correct to leave unresolved and which Node's `require.resolve` would
    // "resolve" to a bogus non-file specifier.
    const looksLikePackageSubpath = /^@?[^./][^/]*\/.+/.test(moduleName);
    if (!looksLikePackageSubpath || nodeModule.isBuiltin(moduleName)) {
      throw error;
    }
    const originDir = path.dirname(fs.realpathSync(context.originModulePath));
    const filePath = require.resolve(moduleName, { paths: [originDir] });
    return { type: 'sourceFile', filePath };
  }
};

module.exports = withNativeWind(config, { input: './global.css' });
