# KnowHub web (`web/`)

Public Angular 22 **SSR** app (Tailwind + CDK). Students and anonymous readers; teacher
authoring under `/author/content`.

## Run locally

From the repo root (after `pnpm dev:infra`, migrate, seed, API + worker):

```bash
pnpm --filter web dev    # http://localhost:4200
```

Dev proxy: `/auth` and `/v1` → `http://localhost:3000` (see `proxy.conf.cjs`).

Mailpit for verification emails: http://localhost:8025

## Routes that exist today (Phase 2)

| Path                                | Notes                                                             |
| ----------------------------------- | ----------------------------------------------------------------- |
| `/`                                 | Home shell                                                        |
| `/auth/sign-in`, `/auth/sign-up`, … | Auth UI                                                           |
| `/content`, `/content/:slug`        | Public list + reader (SSR: meta, OG, hreflang, cover `<picture>`) |
| `/teachers/:id`                     | Public teacher profile                                            |
| `/author/content`                   | Teacher drafts (needs verified teacher — see `docs/07-DEVOPS.md`) |

Locale URLs use `?lang=uz|ru|en` (not path prefixes).

## SSR hosts

`angular.json` → `security.allowedHosts` includes `localhost` for local SSR. Add the
Netlify / production host before deploy. Override at runtime with `NG_ALLOWED_HOSTS` if
needed.

`web/` pins **`zod@4.4.3`** so Vite SSR can resolve `@knowhub/contracts` (owner-approved).

## Build / test

```bash
pnpm --filter web build
pnpm --filter web test
pnpm --filter web serve:ssr:web   # after build; PORT defaults to 4000
```

Use `KNOWHUB_API_BASE_URL` and `KNOWHUB_PUBLIC_ORIGIN` when serving the production SSR
bundle against a local API.
