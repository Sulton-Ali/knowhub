import { Routes } from '@angular/router';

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
    path: 'teachers/:id',
    loadComponent: () =>
      import('./features/teachers/teacher-profile.component').then(
        (m) => m.TeacherProfileComponent,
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
];
