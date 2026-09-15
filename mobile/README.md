# @knowhub/mobile

The KnowHub student mobile app — Expo 57 (managed workflow), Expo Router, NativeWind,
TanStack Query, i18next. See `docs/02-TECH-STACK.md` § Mobile and
`docs/06-ROADMAP.md` Phase 8 for the product scope. Phase 8 M1 laid the scaffold
(routing, styling, i18n, app shell). **Phase 8 M4** added public browsing and reading —
the Home tab (content feed), `app/content/[slug].tsx` (post/video/gallery detail) and
`app/teachers/[id].tsx` (teacher profile) — all unauthenticated `GET`s, see § Reading
below. **Phase 8 M7** (this state) adds the Library tab, `app/library/[id].tsx` (library
link detail) and the Search tab — see § Library & search below. The Profile tab and the
auth client (`mobile/src/auth/**`, `mobile/src/api/http.ts`, `app/(auth)/**`) are a
separate Phase 8 task (M2) not yet landed.

Built for **Expo Go and local dev builds** — no EAS, Apple or Google developer accounts
yet (owner ruling 2026-09-15). `docs/07-DEVOPS.md` § Mobile's EAS Build profiles are a
later Phase 8 task.

## Run it

From the repo root (installs the whole workspace, including this package):

```bash
pnpm install
```

Start the dev server:

```bash
pnpm --filter mobile start
```

This prints a QR code and a Metro URL. Three ways to open the app:

- **Expo Go on a physical phone** — install Expo Go from the App Store / Play Store, make
  sure the phone is on the **same Wi-Fi network** as the dev machine, and scan the QR
  code. A physical device cannot resolve the dev machine's `localhost` — see
  § API URL below.
- **Android emulator** — `pnpm --filter mobile android` (needs Android Studio's emulator
  running, or one it can launch). The emulator's `localhost` alias (`10.0.2.2`) is mapped
  to the host automatically by Expo's dev tooling, so the default API URL works
  unchanged.
- **iOS simulator** (macOS only) — `pnpm --filter mobile ios`.

## API URL

The backend base URL is typed via `app.config.ts`'s `extra.apiUrl` (read in
`src/config.ts`). Default: `http://localhost:3000` — correct for a simulator/emulator,
where `localhost` reaches the dev machine.

A **physical device** is not on the dev machine's network namespace and cannot resolve
`localhost` at all. Find the dev machine's LAN IP (`ipconfig getifaddr en0` on macOS,
`ip addr` on Linux) and set it before starting Metro:

```bash
EXPO_PUBLIC_API_URL=http://192.168.1.23:3000 pnpm --filter mobile start
```

The backend must also be listening on that interface, not just `localhost` — see
`docs/07-DEVOPS.md` § Local development for `pnpm --filter backend dev`.

Same pattern, `extra.webUrl` / `EXPO_PUBLIC_WEB_URL` (default `http://localhost:4200`,
`web/`'s own default dev port) — used as the reading WebView's `baseUrl` (see § Reading
below) and to build the sign-up `callbackURL` (there is no mobile-hosted verify-email
page, so that link opens `web/`'s). Physical devices need it overridden the same way as
`EXPO_PUBLIC_API_URL` above, though a wrong `webUrl` only affects relative-link
resolution inside post bodies and that one email link, not the app's own data fetching.

## Locale behaviour

`src/i18n.ts` reads the device's locale list (`expo-localization`) at startup and picks
the first one KnowHub supports (`uz`, `ru`, `en`), falling back to `uz` if none match.
Translation content comes from `@knowhub/i18n`'s JSON files (`packages/i18n/{uz,ru,en}.json`
— the same files Transloco consumes on `web/`), imported by their package subpath
export directly (`@knowhub/i18n/uz.json`, not the package's main entry point — see the
comment in `src/i18n.ts` for why: Metro/Hermes cannot parse the main entry's dynamic
`import(..., { with: { type: 'json' } })`). There is no in-app language switcher yet
(Phase 8 scope beyond M1); changing the OS language and relaunching the app changes it.

## Reading

Public content — `GET /content`, `GET /content/{slug}`, `GET /content/{id}/related`,
`GET /teachers/{id}` (docs/05-API.md § Content — public reads) — is fetched and parsed
with the `@knowhub/contracts` Zod schemas by `src/api/public.ts` (`fetchPublicJson` +
`useContentList`/`useContent`/`useRelated`/`useTeacher`, all TanStack Query hooks). No
auth: these routes are `@Public()` and send no `Authorization` header.

**WebView rendering.** `ContentDetailResponse.bodyHtml` is server-rendered HTML from
validated ProseMirror (ADR-005) — trusted, never sanitised again on the client.
`src/components/PostBodyWebView.tsx` renders it inside `react-native-webview`, wrapped in
a minimal standalone HTML document (`src/content/body-html-shell.ts`) that inlines the
same colour/type tokens `web/`'s content reader uses, loaded with `source.baseUrl` set to
`WEB_URL` (`web/`'s public base URL, `EXPO_PUBLIC_WEB_URL` / default
`http://localhost:4200`, § API URL's pattern) so a site-relative `href="/foo"` — ADR-005
allows one — resolves the same way it would on `web/`. The WebView doesn't scroll on its
own (`scrollEnabled={false}`) — an injected script posts `document.documentElement
.scrollHeight` back via `postMessage`, clamped to a sane range
(`src/content/clamp-webview-height.ts`) and the component resizes the WebView to match, so
the outer screen's `ScrollView` scrolls the whole page as one unit.

Links open in the system browser, not inside the WebView. The gate is on the **URL**, not
`navigationType`: Android's native `RNCWebViewClient` never sets `navigationType` on its
event at all (confirmed by reading the library's Java source), so a
`navigationType === 'click'` check silently never fires there. Instead,
`originWhitelist={['http://*', 'https://*']}` (the library's own default, explicit here)
means anything outside `http(s)`/`about:blank` — a stray `tel:`/`intent:` link — is handed
to `Linking` by the library itself before our code ever runs (`WebViewShared.tsx`'s
`createOnShouldStartLoadWithRequest`); for what remains, `src/content
/post-body-navigation-policy.ts` (pure, unit-tested) allows only the initial
`baseUrl`/`about:blank` load through and hands every other `http(s)`/`mailto:` request to
`Linking.openURL`, blocking the WebView's own navigation. `setSupportMultipleWindows
={false}` matters here too: the backend's HTML renderer puts `target="_blank"` on every
link, and Android's default window-open handling for that is a silent no-op with no
listener wired up (confirmed by reading `RNCWebChromeClient.java`) — every link tap would
do nothing at all without this prop.

**Embed origins.** Videos never embed `youtube.com` or `vimeo.com` directly.
`src/content/video-embed-url.ts` (mirrors `web/src/app/features/content/video-embed-url.ts`)
builds a `youtube-nocookie.com` or `player.vimeo.com` URL from the already-parsed
`videoProvider`/`videoId` the API returns (never a raw client-supplied URL, ADR-004), and
`src/components/VideoEmbedWebView.tsx` loads it in a 16:9 `react-native-webview`, with
`originWhitelist` locked to exactly those two origins (bare domain strings — a `/*`-suffixed
entry never matches this library's path-less extracted origin, confirmed empirically
against `WebViewShared.tsx`) and `setSupportMultipleWindows={false}` for the same
`target="_blank"` reason as the post body.

**Image caching.** Covers and gallery images use `expo-image`, which does its own
disk+memory caching (no extra config needed) and shows a blurhash placeholder while
loading — simpler than `web/`'s manual canvas-based blurhash paint, but with one gotcha:
`expo-image`'s `placeholder` prop only recognises a blurhash given as the **object** form
`{ blurhash, width, height }`; a bare hash string is sniffed as a plain URI instead (its
`isBlurhashString` check requires an already-prefixed `blurhash:/...` string). `src/content
/blurhash-placeholder.ts` wraps `cover.blurhash`/`image.blurhash` into that object form for
both `ContentCoverImage` and `GalleryPager`. `src/content/pick-cover-image-url.ts` picks
one variant URL (`expo-image` takes a single `source.uri`, not `web/`'s `<picture>`
multi-source model): **md** label preferred, then lg → sm, `avif` → `webp` → `jpeg` within
a label.

**Live parse-check.** `scripts/live-parse-check.mjs` fetches the real backend and parses
the response with the same contracts schemas — a plain Node script, not a Jest test,
because `@react-native/jest-preset`'s test environment has no global `fetch` (confirmed
empirically; `src/api/public.test.ts` mocks it for that reason). Run it against a local
backend (`pnpm --filter backend dev`, see the repo root `docs/07-DEVOPS.md` § Local
development):

```bash
pnpm --filter backend dev            # in one terminal
node mobile/scripts/live-parse-check.mjs   # from the repo root, or `node scripts/live-parse-check.mjs` from mobile/
```

It prints what it fetched and parsed, or a "backend not reachable" line and exits `0` —
it isn't part of `pnpm verify`.

**Trying the screens in Expo Go** — same steps as § Run it above
(`pnpm --filter mobile start`, scan the QR code): the Home tab is the content feed by
default; tap a card for `app/content/[slug].tsx`, or "View teacher" on a post for
`app/teachers/[id].tsx`. Needs the backend reachable from the device/emulator (§ API URL
above) and demo content seeded (`pnpm --filter backend db:seed`) to see any cards.

## Library & search

Both public, no auth — same `fetchPublicJson` pattern as § Reading above, added in
`src/api/public.ts` by `useLibraryList`/`useLibraryItem`/`useCategories`/`useSearch`
(docs/05-API.md § Library, § Search, ADR-002).

**Library tab** (`app/(tabs)/library.tsx`) — `GET /library`, filtered by item type
(`LibraryTypeFilterChips`) and category (`CategoryFilterChips`, fed by `useCategories()`
and `src/taxonomy/flatten-categories.ts` — the tree flattened client-side, the same way
`web/`'s search page does it, since `mobile/` cannot import `web/`'s copy). Infinite
scroll and pull-to-refresh, same pattern as the Home tab. Cards (`LibraryCard`) omit
source/author/category whenever the row has none, rather than showing empty rows.
`app/library/[id].tsx` — `GET /library/{id}`: title, description, an external
"Open link" button (`Linking.openURL`, never opens inside a WebView), and metadata
(source, author, published year, the linked resource's language, and reachability —
`isReachable`/`lastCheckedAt`, `null` until the periodic link-checker runs once). The
category row links back to the Library tab pre-filtered to that category.

**Search tab** (`app/(tabs)/search.tsx`) — `GET /search` only, never Meilisearch directly
(ADR-002: the API hydrates hits from Postgres and re-checks visibility before
responding). The text input is debounced 300ms (`src/search/use-debounced-value.ts`)
before it reaches `useSearch`, which itself only fires once the debounced text is 2+
characters (`search.prompt` is shown below that, an "idle" state distinct from
`search.empty`'s "ran and found nothing"). Below the debounce, category chips
(`CategoryFilterChips`, shared with the Library tab) narrow the same request. Results are
grouped into "Content"/"Library" sections: a content hit is adapted into a
`ContentListItem` by `src/search/to-content-list-item.ts` so the section can reuse
`ContentCard` rather than a near-duplicate — see that file's comment for exactly which
fields a search hit carries and which are harmless unused placeholders — and a library
hit reuses the same compact `LibraryCard` § Library tab uses, minus the fields a search
hit doesn't carry (source/author/category).

## Profile, badges, certificates

`src/api/profile.ts` is the bearer-attaching counterpart to `src/api/public.ts`
(docs/05-API.md § Scoring and gamification, § Certificates) — a small `fetchAuthJson`
wraps `src/api/http.ts`'s `apiFetch` with the same "parse with the `@knowhub/contracts`
schema, throw `KnowHubApiError` on a non-2xx or a failed parse" shape `fetchPublicJson`
already established, reusing that same `KnowHubApiError` class so every screen checks one
error shape regardless of which helper fetched it.

**No single "my profile" endpoint exists.** `GET /users/me/verified-probe`
(`UsersAccountController`) is the only route under `users/me`, and it carries no profile
fields — not the profile-identity endpoint the phase brief guessed might exist. `name`/
`email`/`emailVerified` come from the already-hydrated better-auth session
(`useAuthSession`, `src/auth/session.ts`), the same source `app/(tabs)/profile.tsx` always
read. `useMyProfile()` composes the two REST-backed pieces instead: `GET /me/roles`
(roles) and `GET /me/stats` (`totalPoints`, `rank`, both nullable-safe). `useMyBadges()`/
`useMyCertificates()` are `GET /me/badges`/`GET /me/certificates`, cursor-paginated.
`useLeaderboard(scope, period, scopeId?)` is `GET /leaderboard` — public, but fetched via
`apiFetch` per this task's brief; `app/leaderboard.tsx` only ever calls it with
`scope: 'global'` (period chips only, no scope picker — same MVP posture
`web/src/app/features/leaderboard/leaderboard-query.ts` documents: no data source for a
picker this phase). `useVerifyCertificate(code)` goes through the PUBLIC helper
(`fetchPublicJson`, `src/api/public.ts`) instead — a shared verify link must work for a
signed-out reader.

**`GET /certificates/{id}/download` is a real `302`, not a `202`.** The phase brief's
"handles 202/409" guess doesn't match the doc or the code:
`docs/05-API.md` § Certificates says "`302` to a signed MinIO URL, 5 min TTL", and
`CertificatesController#download` is `@Redirect()` returning `{ url, statusCode: 302 }`.
`useCertificateDownload(id)` (a `useMutation`) calls `apiFetch` with fetch's default
`redirect: 'follow'`; the resolved `response.url` is the final (MinIO) URL per the Fetch
spec — that's all `Linking.openURL` needs, so the body (the PDF itself) is never read.
`409 CERTIFICATE_NOT_RENDERED` — `certificates.service.ts#download`'s "not rendered yet"
case, before the `certificate.render` worker has produced a PDF — surfaces as a normal
`KnowHubApiError`, rendered via the existing `errors.CERTIFICATE_NOT_RENDERED` copy.
Live-checked against a locally seeded certificate (`pnpm --filter backend dev:worker`
running): the worker had already rendered it, so the download resolved a real signed
MinIO URL redirecting to an actual PDF — the `409` path exists but wasn't exercised by
that particular seed row.

**The `Authorization` header does not follow that redirect, and that's intentional
platform behaviour, not something this code arranges** (review MINOR 3): iOS's
`RCTHTTPRequestHandler` rebuilds the redirected request from the redirect response alone
in `willPerformHTTPRedirection`, dropping the original headers, and Android's OkHttp
strips `Authorization` on a cross-host redirect the same way. Harmless — the MinIO URL
carries its own auth in the presigned query string — but it is React Native networking
behaviour, not this module's, and worth re-checking after any RN upgrade that touches
networking (see `useCertificateDownload`'s doc comment in `src/api/profile.ts`).

`app/certificates/[id].tsx` takes **only an `id` route param — every displayed field
(title, code, issued date, score, revoked state) is read back out of
`useMyCertificates()`'s own TanStack Query cache, never trusted from the URL.** A crafted
or edited deep link can put anything it likes into a route param before this screen ever
runs; reading the fields the caller ACTUALLY owns out of the same cache
`app/(tabs)/profile.tsx` populates closes that hole (review MAJOR C — the original design
trusted the params directly). A non-owned/crafted id, or a signed-out visit, both collapse
to the same `ErrorState` `NOT_FOUND` — the same existence-opaque posture the backend's own
`GET /certificates/{id}/download` already takes for a wrong holder. Known gap: only the
pages `useMyCertificates()` has actually loaded are searched, so a caller with enough
certificates that the target sits past the first page and deep-links straight past the
profile screen (which would have paged further) still sees `NOT_FOUND` — there remains no
by-id backend read to fall back to.

"Open PDF" runs the download flow above, guarded by `src/profile/certificate-links.ts`'s
`isHttpUrl` before ever calling `Linking.openURL` — `https://` always allowed;
`http://` only for a loopback/private dev host (`localhost`/`127.0.0.1`/`10.x`/`192.168.x`,
review MINOR 4), since a real deployment's MinIO is always `https://` and accepting
arbitrary `http://` would trust an unencrypted redirect target. "Share verification link"
shares `buildVerifyUrl(code)` (`${WEB_URL}/verify/{code}`) via RN's `Share.share` — hidden
for a revoked certificate (review MINOR 7: nothing legitimate to share once revoked), the
same public page `app/certificates/verify/[code].tsx` and `web/`'s
`certificate-verify.component.ts` both serve. That verify screen itself has no in-app
entry point yet — it's pre-built plumbing for the OS-level deep-link box Phase 8 M8 wires
up (review MINOR 5).

**Cross-user cache safety on a shared device (review MAJOR B).** Every `['me', …]` query
key (`useMyProfile`/`useMyBadges`/`useMyCertificates`) carries the signed-in user's id, so
a second account signing in without an app restart can never read the first account's
cached stats/badges/certificates under an identical key. `app/_layout.tsx` additionally
mounts a `MeQueryCacheGuard` that runs `useDropMeQueriesOnUserChange()`
(`src/api/profile.ts`): on every change of the signed-in user id — to `null` (sign-out) or
to a different id — it calls `queryClient.removeQueries({ queryKey: ['me'] })`, clearing
every cached `['me', …]` entry outright rather than waiting on `gcTime`.

## Taking a test

Server-authoritative attempts, same rules as `web/`'s `features/attempts/*`
(docs/05-API.md § Assessment — taking a test; ADR-007; correctness-critical, AGENTS.md).
`src/api/attempts.ts` holds every authenticated call — `startAttempt`, `resumeAttempt`,
`saveAnswer`, `submitAttempt`, `fetchAttemptReview` — plus the TanStack Query hooks
screens use (`useStartAttempt`, `useAttempt`, `useSaveAnswer`, `useSubmitAttempt`,
`useAttemptReview`). Every response is parsed through the `@knowhub/contracts` schemas;
this module declares no shape of its own.

**No public test-detail read exists.** `docs/05-API.md` states plainly there is no
`GET /tests/{id}` — the only pool/translations read for a test
(`testAuthoringDetailResponseSchema`, via `PUT /tests/{id}/questions`) and the list read
(`GET /tests`) are both `teacher + owner`-only authoring routes, and no attempt endpoint
returns a test's `title`/`description`/`timeLimitSeconds`/`passScorePercent` either — a
student never learns the pass mark at all, only `passed: true/false` after grading.
`web/`'s own `attempt-start.component.ts` confirms this isn't a mobile-only gap: it starts
an attempt directly with no intro/detail screen of its own. `app/tests/[id].tsx` renders
what its caller already knows — an optional `?title=` route param — plus the Start
action; it does not invent question count, time limit or pass mark from nowhere. This is
flagged back to the owner as a decomposition gap, not silently worked around.

**Screens** (`app/tests/[id].tsx`, `app/attempts/[id].tsx`, `app/attempts/[id]/review.tsx`):

- Test intro — title (from the route param, or a fallback) and a Start button.
  Unauthenticated tap pushes `/sign-in` (checked via `useAuthSession()` before ever
  calling the API) rather than round-tripping a guaranteed `401`; `router.replace`s to
  the paper on success so the back stack can't re-trigger a second start.
- The paper — top bar (question counter, countdown, save state), a horizontal
  question-map rail (answered/unanswered/current), one `AnswerCard`
  (`src/attempts/answer-card.tsx`) per question type (`single_choice`/`true_false`
  render identically — a radio-style list of the server's already-localised option
  text, no hardcoded "True"/"False" label), Previous/Next, and a confirm-then-submit
  button (`Alert.alert`).
- Review — the only screen that ever renders `correctAnswer`/`explanation`, both
  optional per entry per the reveal gate, rendered as-is and never re-implemented
  client-side.

**The countdown is display only** (`src/attempts/attempt-clock.ts`, ported from `web/`'s
identical module — pure functions, no framework dependency). `serverTime` from the start/
resume response is used to compute a one-time clock-skew offset; every later tick renders
`deadlineAt - (deviceNow + offset)`. Nothing here ever blocks a write — the countdown
reaching zero leaves the paper editable and submittable, and only the server's
`410 ATTEMPT_DEADLINE_PASSED` (on an answer write or submit) closes the screen. Comment at
the call site names AGENTS.md hard rule 4 explicitly. At zero, a `time-up` banner
(`attempt.timeUp`) tells the student time is up without disabling anything on the screen.

**Autosave** (`src/attempts/answer-save-queue.ts`, ported from `web/`'s `AnswerSaveQueue`
— same one-in-flight-per-question, revision-tracked, offline-tolerant retry with backoff,
reshaped from an Angular signal store into a plain subscribe/snapshot store consumed via
`useSyncExternalStore`). Choice answers enqueue immediately on tap; `short_answer` drafts
debounce 800ms (`src/attempts/debounced-autosave.ts`, same port) before enqueueing. A
terminal (non-retryable) failure code closes the paper on
`ATTEMPT_DEADLINE_PASSED`/`ATTEMPT_NOT_IN_PROGRESS`, or redirects to sign-in on
`UNAUTHENTICATED` — never a human sentence, always the machine-readable `code`. A
`retry-save` button appears next to the save-state indicator whenever it reads
`failed`/`retrying` and calls `saveQueue.retryNow()` on tap.

**Idempotency.** `POST /attempts/{id}/submit` requires an `Idempotency-Key` header,
validated as a `uuid`. `src/attempts/submit-idempotency-key.ts` mints one — via
`src/attempts/random-uuid.ts`, a hand-rolled RFC 4122 v4 generator, since neither
`crypto.randomUUID` nor `getRandomValues` is available in this app and adding
`expo-crypto`/`react-native-get-random-values` would need owner approval first
(AGENTS.md hard rule 9) — once per `attemptId`, and hands back the SAME key on every
later call, so a retry after a network failure replays the original submit rather than
presenting as a new one — matching `docs/05-API.md`'s own note that the endpoint stores
no idempotency record at all and relies on this being structural.

**Resume is the only load path**, including the first render right after start:
`app/attempts/[id].tsx` never trusts anything the intro screen or the start response
handed it — it navigates to `/attempts/{attemptId}` and `GET`s the identical frozen paper
fresh, with recorded answers, the same way an app restart mid-attempt would.

**Tests** — `src/attempts/*.test.ts(x)` and `src/api/attempts.test.tsx`:
`paper-secrecy.test.ts` proves `attemptStartResponseSchema`/`attemptResumeResponseSchema`
(`z.strictObject` throughout) reject a fixture with an injected `isCorrect`/
`explanation`/`answerKey` rather than silently stripping it; `attempt-clock.test.ts` pins
the skew/remaining/format math for a device clock ahead and behind the server;
`submit-idempotency-key.test.ts` proves key reuse on retry; `answer-save-queue.test.ts`
and `debounced-autosave.test.ts` cover the autosave machinery; `attempts.test.tsx` covers
every API call's shape, error mapping and a hook-level idempotency-key-reuse check;
screen-level tests render each question type, mark answered chips, exercise the 410 →
closed-state path, and render review explanations/withheld-answers.

## Design tokens

`tailwind.config.js` mirrors the colour, radius and font vocabulary in
`web/src/styles.css`'s `@theme` block (same values, different mechanism — NativeWind 4.2.6
runs on the Tailwind v3 engine, not `web/`'s Tailwind v4 CSS-native config; see the
comment at the top of `tailwind.config.js`). Font: `web/` bundles Geist via a web-only npm
package with no native equivalent — `fontFamily` is left at Tailwind's default (the
platform system font) until a later task adds the font files via `expo-font`.

## Two dependency-graph issues fixed getting NativeWind + Expo Router to bundle

`metro.config.js` is stock Expo (`getDefaultConfig` + `withNativeWind`, nothing else) —
it does not need to be anything more, once the actual causes below are fixed at the
`package.json` level:

- `nativewind`'s `jsx-runtime` re-exports `react-native-css-interop/jsx-runtime`
  (`babel-preset-expo`'s `jsxImportSource: 'nativewind'` option imports it), but
  `react-native-css-interop` was only ever a **transitive** dependency (of `nativewind`),
  not declared directly — so it wasn't guaranteed to land inside `mobile/node_modules`
  where Metro's resolver looks first from `mobile/app/**` files. Declaring
  `react-native-css-interop` 0.2.6 as a **direct** dependency of `mobile/` (exact,
  matching `nativewind`'s own pinned version) fixes this outright; no custom Metro
  resolver logic is needed. (An earlier version of this file worked around the symptom
  with a `resolver.resolveRequest` fallback — the real fix is the missing direct
  dependency, not a Metro limitation.)
- A stray `@babel/generator@8.x` elsewhere in the monorepo's dependency graph was reachable
  by `react-native-worklets`' Babel plugin (an undeclared/phantom dependency of that
  package), crashing the worklet transform with a Babel-8-vs-7 API mismatch. Pinned
  `@babel/core` and `@babel/generator` explicitly in `devDependencies` to force a
  consistent 7.x resolution.

## Quality

```bash
pnpm --filter mobile lint        # eslint (root flat config)
pnpm --filter mobile typecheck   # tsc --noEmit
pnpm --filter mobile test        # jest (jest-expo preset)
```

All three run as part of the root `pnpm lint` / `pnpm typecheck` / `pnpm test` (and
therefore `pnpm verify`), same as every other workspace package.

Test runner is **Jest via `jest-expo`**, not Vitest (the rest of the monorepo's default):
Vitest has no reliable out-of-the-box transform for React Native's Flow-typed source and
native module mocks, whereas `jest-expo` is Expo's own SDK-matched preset built exactly
for this. Route files under `app/` are Expo Router routes — test files live in `src/`
(`src/screens/HomeScreen.test.tsx`), not colocated in `app/`, because Expo Router's file
scanner picks up every file under `app/` as a potential route/bundle input, which pulled a
Node-only test dependency into the app bundle when a test briefly lived there.

`@testing-library/react-native` 14.0.1's `fireEvent.*` helpers (`fireEvent.press`,
`fireEvent.changeText`, ...) are `async` and must be `await`ed — an unawaited call fires
the underlying handler outside the test's `act()` scope, so a following state read (or
assertion) sees stale values instead of the update.

## Verify Metro resolves the monorepo

```bash
pnpm --filter mobile exec expo export --platform android
pnpm --filter mobile exec expo export --platform ios
```

Both must produce a `dist/` bundle without a resolver error. `expo export` (all
platforms, including web) is **not** expected to succeed — `web/` is a separate Angular
app; this package has no `react-native-web` dependency and does not target a web build.
