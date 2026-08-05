import { isPlatformBrowser } from '@angular/common';
import {
  Injectable,
  PLATFORM_ID,
  inject,
  signal,
  type WritableSignal,
} from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

import { createKnowhubAuthClient, type KnowhubAuthClient } from './create-knowhub-auth-client';
import { KNOWHUB_API_BASE_URL } from './knowhub-api-url';

export type AuthSessionUser = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
};

export type AuthSessionState = {
  user: AuthSessionUser;
};

@Injectable({ providedIn: 'root' })
export class AuthSessionService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly apiBaseUrl = inject(KNOWHUB_API_BASE_URL);
  private readonly transloco = inject(TranslocoService);

  readonly session: WritableSignal<AuthSessionState | null> = signal(null);
  readonly sessionPending = signal(false);

  private readonly client: KnowhubAuthClient = createKnowhubAuthClient(
    this.apiBaseUrl,
    () => this.transloco.getActiveLang(),
  );

  async hydrateSession(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    await this.refreshSession();
  }

  async refreshSession(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    this.sessionPending.set(true);
    try {
      const result = await this.client.getSession();
      const user = result.data?.user;
      if (user?.id && user.email) {
        this.session.set({
          user: {
            id: user.id,
            email: user.email,
            name: user.name ?? user.email,
            emailVerified: Boolean(user.emailVerified),
          },
        });
      } else {
        this.session.set(null);
      }
    } finally {
      this.sessionPending.set(false);
    }
  }

  async signInEmail(input: { email: string; password: string }): Promise<void> {
    await this.client.signIn.email({
      email: input.email,
      password: input.password,
    });
    await this.refreshSession();
  }

  async signUpEmail(input: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    dateOfBirth?: string;
    callbackURL: string;
  }): Promise<void> {
    const name = `${input.firstName} ${input.lastName}`.trim();
    await this.client.signUp.email({
      email: input.email,
      password: input.password,
      name,
      firstName: input.firstName,
      lastName: input.lastName,
      ...(input.dateOfBirth ? { dateOfBirth: input.dateOfBirth } : {}),
      callbackURL: input.callbackURL,
    } as never);
  }

  async signOut(): Promise<void> {
    await this.client.signOut();
    this.session.set(null);
  }

  async verifyEmail(token: string): Promise<void> {
    await this.client.verifyEmail({
      query: { token },
    });
    await this.refreshSession();
  }

  async forgetPassword(input: { email: string; redirectTo: string }): Promise<void> {
    await this.client.requestPasswordReset({
      email: input.email,
      redirectTo: input.redirectTo,
    });
  }

  async resetPassword(input: { token: string; newPassword: string }): Promise<void> {
    await this.client.resetPassword({
      newPassword: input.newPassword,
      token: input.token,
    });
  }
}
