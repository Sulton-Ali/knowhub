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
    path: 'author/**',
    renderMode: RenderMode.Client,
  },
  {
    path: '**',
    renderMode: RenderMode.Prerender,
  },
];
