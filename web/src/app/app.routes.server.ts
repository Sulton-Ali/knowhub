import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  // Home renders a "New this week" band from the live content list — that must not be
  // baked into the build-time static shell (it would go stale/broken until redeploy).
  // Server rendered per request, like content/library/search below.
  {
    path: '',
    renderMode: RenderMode.Server,
  },
  {
    path: 'content/**',
    renderMode: RenderMode.Server,
  },
  {
    path: 'teachers/**',
    renderMode: RenderMode.Server,
  },
  {
    path: 'library/**',
    renderMode: RenderMode.Server,
  },
  {
    path: 'search',
    renderMode: RenderMode.Server,
  },
  {
    path: 'categories/**',
    renderMode: RenderMode.Server,
  },
  // Public, session-free certificate verification (docs/03-ARCHITECTURE.md § 5). Server
  // rendered like content/library/teachers, not prerendered — the code segment is
  // unbounded and not known at build time.
  {
    path: 'verify/**',
    renderMode: RenderMode.Server,
  },
  // Public leaderboard reads — server rendered like search/content, no dynamic segment.
  {
    path: 'leaderboard',
    renderMode: RenderMode.Server,
  },
  {
    path: 'author/**',
    renderMode: RenderMode.Client,
  },
  // The caller's own `/me/*` state — same "never prerender or SSR one user's data" reasoning
  // as `attempts/**` below, minus the countdown-specific clock-sync detail.
  {
    path: 'profile',
    renderMode: RenderMode.Client,
  },
  // Same reasoning as `profile` above: `req.knowHubUserId`-scoped notification state.
  {
    path: 'notifications',
    renderMode: RenderMode.Client,
  },
  // Same reasoning as `profile` above: `req.knowHubUserId`-scoped application state.
  {
    path: 'apply-to-teach',
    renderMode: RenderMode.Client,
  },
  // Live, authenticated, per-student state: an attempt paper and its countdown must never
  // be prerendered or server-rendered. A cached shell of one student's exam served to
  // another is the failure this entry exists to prevent — and the countdown is only honest
  // once the browser has measured its own clock against `serverTime`.
  {
    path: 'tests/:testId/attempt',
    renderMode: RenderMode.Client,
  },
  {
    path: 'attempts/**',
    renderMode: RenderMode.Client,
  },
  {
    path: '**',
    renderMode: RenderMode.Prerender,
  },
];
