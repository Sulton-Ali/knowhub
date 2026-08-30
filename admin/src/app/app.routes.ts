import { Routes } from '@angular/router';

import { moderatorSessionGuard } from './moderation/moderator-session.guard';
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
      {
        path: 'auth/sign-in',
        loadComponent: () => import('./auth/sign-in.component').then((m) => m.SignInComponent),
      },
      {
        path: 'auth/sign-up',
        loadComponent: () => import('./auth/sign-up.component').then((m) => m.SignUpComponent),
      },
      {
        path: 'auth/verify-email',
        loadComponent: () =>
          import('./auth/verify-email.component').then((m) => m.VerifyEmailComponent),
      },
      {
        path: 'auth/forgot-password',
        loadComponent: () =>
          import('./auth/forgot-password.component').then((m) => m.ForgotPasswordComponent),
      },
      {
        path: 'auth/reset-password',
        loadComponent: () =>
          import('./auth/reset-password.component').then((m) => m.ResetPasswordComponent),
      },
      {
        path: 'moderation',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./moderation/moderation-queue.component').then((m) => m.ModerationQueueComponent),
      },
      {
        path: 'moderation/:targetType/:targetId',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./moderation/moderation-detail.component').then(
            (m) => m.ModerationDetailComponent,
          ),
      },
    ],
  },
];
