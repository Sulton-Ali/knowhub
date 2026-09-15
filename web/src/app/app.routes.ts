import { Routes } from '@angular/router';

import { teacherSessionGuard } from './features/content-editor/teacher-session.guard';
import { notificationsSessionGuard } from './features/notifications/notifications-session.guard';
import { profileSessionGuard } from './features/profile/profile-session.guard';
import { teacherApplicationSessionGuard } from './features/teacher-application/teacher-application-session.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./features/home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'content',
    loadComponent: () =>
      import('./features/content/content-list.component').then((m) => m.ContentListComponent),
  },
  {
    path: 'content/:slug',
    loadComponent: () =>
      import('./features/content/content-reader.component').then((m) => m.ContentReaderComponent),
  },
  {
    path: 'search',
    loadComponent: () =>
      import('./features/search/search.component').then((m) => m.SearchComponent),
  },
  {
    // The browse page is gone (owner ruling 2026-09-15); categories now live as filters
    // inside content/library. Keep the path so an old bookmark lands somewhere, not on
    // NG04002 (there is no `**` fallback route in this config).
    path: 'categories',
    redirectTo: 'library',
  },
  {
    path: 'library',
    loadComponent: () =>
      import('./features/library/library-list.component').then((m) => m.LibraryListComponent),
  },
  {
    path: 'library/:id',
    loadComponent: () =>
      import('./features/library/library-detail.component').then((m) => m.LibraryDetailComponent),
  },
  {
    path: 'tests/:testId/attempt',
    loadComponent: () =>
      import('./features/attempts/attempt-start.component').then((m) => m.AttemptStartComponent),
  },
  {
    path: 'attempts/:attemptId/review',
    loadComponent: () =>
      import('./features/attempts/attempt-review.component').then((m) => m.AttemptReviewComponent),
  },
  {
    path: 'attempts/:attemptId',
    loadComponent: () =>
      import('./features/attempts/take-attempt.component').then((m) => m.TakeAttemptComponent),
  },
  {
    // Public, session-free — the URL every certificate's QR code encodes
    // (docs/03-ARCHITECTURE.md § 5). Deliberately not linked from main navigation.
    path: 'verify/:code',
    loadComponent: () =>
      import('./features/certificates/certificate-verify.component').then(
        (m) => m.CertificateVerifyComponent,
      ),
  },
  {
    path: 'teachers/:id',
    loadComponent: () =>
      import('./features/teachers/teacher-profile.component').then(
        (m) => m.TeacherProfileComponent,
      ),
  },
  {
    // Public, cursor-paginated — scope has no picker in this MVP (`leaderboard-query.ts`);
    // `scope`/`scopeId` are deep-link-only query params.
    path: 'leaderboard',
    loadComponent: () =>
      import('./features/leaderboard/leaderboard.component').then((m) => m.LeaderboardComponent),
  },
  {
    // The caller's own points, rank, badges and certificates — `req.knowHubUserId`-scoped,
    // never a shell worth prerendering (see `app.routes.server.ts`).
    path: 'profile',
    canActivate: [profileSessionGuard],
    loadComponent: () =>
      import('./features/profile/profile.component').then((m) => m.ProfileComponent),
  },
  {
    // The caller's own `/me/notifications`, `req.knowHubUserId`-scoped — same posture as
    // `/profile`, never a shell worth prerendering (see `app.routes.server.ts`).
    path: 'notifications',
    canActivate: [notificationsSessionGuard],
    loadComponent: () =>
      import('./features/notifications/notifications-list.component').then(
        (m) => m.NotificationsListComponent,
      ),
  },
  {
    // Any signed-in user's own `/me/teacher-application` — apply and check status
    // (docs/05-API.md § Moderation, P7-T20). Never a shell worth prerendering or SSR-ing,
    // same reasoning as `profile`/`notifications` above.
    path: 'apply-to-teach',
    canActivate: [teacherApplicationSessionGuard],
    loadComponent: () =>
      import('./features/teacher-application/teacher-application.component').then(
        (m) => m.TeacherApplicationComponent,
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
    path: 'author/content',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/content-editor/content-mine.component').then(
        (m) => m.ContentMineComponent,
      ),
  },
  {
    path: 'author/content/new',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/content-editor/content-editor.component').then(
        (m) => m.ContentEditorNewComponent,
      ),
  },
  {
    path: 'author/content/:id/edit',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/content-editor/content-editor.component').then(
        (m) => m.ContentEditorComponent,
      ),
  },
  {
    path: 'author/assessment/banks',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/assessment/assessment-banks-mine.component').then(
        (m) => m.AssessmentBanksMineComponent,
      ),
  },
  {
    path: 'author/assessment/banks/:id',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/assessment/assessment-bank-detail.component').then(
        (m) => m.AssessmentBankDetailComponent,
      ),
  },
  {
    path: 'author/assessment/banks/:bankId/questions/new',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/assessment/assessment-question-editor.component').then(
        (m) => m.AssessmentQuestionEditorComponent,
      ),
  },
  {
    path: 'author/assessment/questions/:questionId/edit',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/assessment/assessment-question-editor.component').then(
        (m) => m.AssessmentQuestionEditorComponent,
      ),
  },
  {
    path: 'author/assessment/tests',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/assessment/assessment-tests-mine.component').then(
        (m) => m.AssessmentTestsMineComponent,
      ),
  },
  {
    path: 'author/assessment/tests/new',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/assessment/assessment-test-editor.component').then(
        (m) => m.AssessmentTestEditorComponent,
      ),
  },
  {
    path: 'author/assessment/tests/:id/edit',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/assessment/assessment-test-editor.component').then(
        (m) => m.AssessmentTestEditorComponent,
      ),
  },
  {
    // The caller's own library submissions, every status (docs/05-API.md § Library —
    // `GET /library/mine`, P7-T16b).
    path: 'author/library',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/library/library-mine.component').then((m) => m.LibraryMineComponent),
  },
  {
    // The caller's own paths, every status (docs/05-API.md § Learning paths —
    // `GET /paths/mine`, P7-T21b).
    path: 'author/paths',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/paths/paths-mine.component').then((m) => m.PathsMineComponent),
  },
  {
    path: 'author/paths/new',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/paths/path-builder-new.component').then((m) => m.PathBuilderNewComponent),
  },
  {
    path: 'author/paths/:id/edit',
    canActivate: [teacherSessionGuard],
    loadComponent: () =>
      import('./features/paths/path-builder-edit.component').then(
        (m) => m.PathBuilderEditComponent,
      ),
  },
];
