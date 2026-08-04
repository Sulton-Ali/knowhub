import { Routes } from '@angular/router';

import { AdminShellComponent } from './shell/admin-shell.component';

export const routes: Routes = [
  {
    path: '',
    component: AdminShellComponent,
    children: [
      {
        path: '',
        loadComponent: () => import('./features/home/home.component').then((m) => m.HomeComponent),
      },
    ],
  },
];
