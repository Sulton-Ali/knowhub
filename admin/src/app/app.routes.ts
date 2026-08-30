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
        // The admin landing screen — the platform dashboard (Phase 7 T11c, roadmap
        // "Platform dashboard"). Guarded like every other area of this moderator/
        // super_admin-only console; a signed-out visitor is bounced to sign-in instead of
        // seeing a dead placeholder.
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./dashboard/platform-dashboard.component').then(
            (m) => m.PlatformDashboardComponent,
          ),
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
      {
        path: 'taxonomy/categories',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./taxonomy/categories-admin.component').then((m) => m.CategoriesAdminComponent),
      },
      {
        path: 'taxonomy/tags',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./taxonomy/tags-admin.component').then((m) => m.TagsAdminComponent),
      },
      {
        path: 'badges',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./badges/badges-list.component').then((m) => m.BadgesListComponent),
      },
      {
        path: 'badges/new',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./badges/badge-form.component').then((m) => m.BadgeFormComponent),
      },
      {
        path: 'badges/:id',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./badges/badge-form.component').then((m) => m.BadgeFormComponent),
      },
      {
        path: 'people/applications',
        // Moderator-level: server enforces `@Auth('moderator')` (docs/05-API.md § Moderation
        // (admin panel)); the guard, like `moderatorSessionGuard`'s own doc comment, only
        // checks for a hydrated session, same posture every route gate in this app uses.
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./teacher-applications/teacher-applications-list.component').then(
            (m) => m.TeacherApplicationsListComponent,
          ),
      },
      {
        path: 'people/applications/:id',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./teacher-applications/teacher-application-detail.component').then(
            (m) => m.TeacherApplicationDetailComponent,
          ),
      },
      {
        path: 'people/reports',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./reports/reports-list.component').then((m) => m.ReportsListComponent),
      },
      {
        path: 'people/reports/:id',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./reports/report-detail.component').then((m) => m.ReportDetailComponent),
      },
      {
        path: 'people/users',
        // super_admin-only: server enforces `@Auth('super_admin')`. Same session-only guard
        // reuse as above — role gating is the API's job, not the client's.
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./roles/admin-users-list.component').then((m) => m.AdminUsersListComponent),
      },
      {
        path: 'people/users/:id',
        canActivate: [moderatorSessionGuard],
        loadComponent: () =>
          import('./roles/admin-user-detail.component').then((m) => m.AdminUserDetailComponent),
      },
    ],
  },
];
