import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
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
  {
    path: 'author/**',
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
