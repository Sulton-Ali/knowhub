import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type { AdminUser, AdminUsersResponse } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { AuthSessionService } from '../auth/auth-session.service';
import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { AdminUserDetailComponent } from './admin-user-detail.component';
import { AdminUsersApiService } from './admin-users-api.service';
import { AdminUsersStore } from './admin-users-store.service';

const ROW: AdminUser = {
  id: 'user-1',
  email: 'teacher@example.com',
  name: 'Teacher One',
  firstName: 'Teacher',
  lastName: 'One',
  status: 'active',
  roles: ['student', 'teacher'],
  createdAt: '2026-08-04T10:00:00.000Z',
};

function sessionFor(userId: string | null) {
  return {
    session: signal(
      userId
        ? { user: { id: userId, email: 'caller@example.com', name: 'Caller', emailVerified: true } }
        : null,
    ),
  };
}

async function setup(options: {
  grantRole?: AdminUsersApiService['grantRole'];
  revokeRole?: AdminUsersApiService['revokeRole'];
  getUsers?: AdminUsersApiService['getUsers'];
  find?: AdminUsersStore['find'];
  callerId?: string | null;
}) {
  const store = {
    find: vi.fn(options.find ?? (() => ROW)),
    put: vi.fn(),
  };
  await TestBed.configureTestingModule({
    imports: [AdminUserDetailComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id: 'user-1' }) } },
      },
      {
        provide: AdminUsersApiService,
        useValue: {
          grantRole: options.grantRole ?? vi.fn(),
          revokeRole: options.revokeRole ?? vi.fn(),
          getUsers: options.getUsers ?? vi.fn(),
        },
      },
      { provide: AdminUsersStore, useValue: store },
      { provide: AuthSessionService, useValue: sessionFor(options.callerId ?? 'someone-else') },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(AdminUserDetailComponent);
  fixture.detectChanges();
  return { fixture, store };
}

describe('AdminUserDetailComponent', () => {
  it('reads the row from the store cache (no single-item GET exists)', async () => {
    const { fixture, store } = await setup({});

    expect(store.find).toHaveBeenCalledWith('user-1');
    expect(fixture.componentInstance.item()).toMatchObject({ id: 'user-1' });
  });

  it('revoke requires arm then confirm before calling the API', async () => {
    const revokeRole = vi.fn(() =>
      of({ ...ROW, roles: ['student'] } satisfies AdminUser),
    ) as unknown as AdminUsersApiService['revokeRole'];
    const { fixture } = await setup({ revokeRole });

    fixture.componentInstance.armRevoke('teacher');
    fixture.detectChanges();
    expect(revokeRole).not.toHaveBeenCalled();
    expect(fixture.componentInstance.isPendingRevoke('teacher')).toBe(true);

    fixture.componentInstance.confirmRevoke(ROW, 'teacher');
    fixture.detectChanges();

    expect(revokeRole).toHaveBeenCalledWith('user-1', 'teacher');
    expect(fixture.componentInstance.item()?.roles).toEqual(['student']);
    expect(fixture.componentInstance.isPendingRevoke('teacher')).toBe(false);
  });

  it('cancelAction() clears the armed state without calling the API', async () => {
    const revokeRole = vi.fn() as unknown as AdminUsersApiService['revokeRole'];
    const { fixture } = await setup({ revokeRole });

    fixture.componentInstance.armRevoke('teacher');
    fixture.componentInstance.cancelAction();
    fixture.detectChanges();

    expect(fixture.componentInstance.isPendingRevoke('teacher')).toBe(false);
    expect(revokeRole).not.toHaveBeenCalled();
  });

  it('grant requires arm then confirm before calling the API', async () => {
    const grantRole = vi.fn(() =>
      of({ ...ROW, roles: ['student', 'teacher', 'moderator'] } satisfies AdminUser),
    ) as unknown as AdminUsersApiService['grantRole'];
    const { fixture } = await setup({ grantRole });

    fixture.componentInstance.grantForm.controls.role.setValue('moderator');
    fixture.componentInstance.armGrant(ROW);
    fixture.detectChanges();
    expect(grantRole).not.toHaveBeenCalled();
    expect(fixture.componentInstance.isPendingGrant()).toBe(true);

    fixture.componentInstance.confirmGrant(ROW);
    fixture.detectChanges();

    expect(grantRole).toHaveBeenCalledWith('user-1', 'moderator');
    expect(fixture.componentInstance.item()?.roles).toContain('moderator');
  });

  it('disables revoking the caller\'s OWN super_admin role client-side', async () => {
    const superAdminRow: AdminUser = { ...ROW, roles: ['super_admin'] };
    const { fixture } = await setup({
      find: () => superAdminRow,
      callerId: 'user-1',
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.cannotSelfRevokeSuperAdmin(superAdminRow, 'super_admin')).toBe(
      true,
    );
    const button = (fixture.nativeElement as HTMLElement).querySelector(
      'li[data-role="super_admin"] button[data-revoke-button]',
    ) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('does NOT disable revoking super_admin from a DIFFERENT user', async () => {
    const superAdminRow: AdminUser = { ...ROW, roles: ['super_admin'] };
    const { fixture } = await setup({
      find: () => superAdminRow,
      callerId: 'someone-else',
    });
    fixture.detectChanges();

    expect(fixture.componentInstance.cannotSelfRevokeSuperAdmin(superAdminRow, 'super_admin')).toBe(
      false,
    );
  });

  it('surfaces CANNOT_REVOKE_OWN_SUPER_ADMIN translated when the server rejects it anyway', async () => {
    const revokeRole = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'CANNOT_REVOKE_OWN_SUPER_ADMIN' } },
          }),
      ),
    ) as unknown as AdminUsersApiService['revokeRole'];
    const { fixture } = await setup({ revokeRole });

    fixture.componentInstance.armRevoke('teacher');
    fixture.componentInstance.confirmRevoke(ROW, 'teacher');
    fixture.detectChanges();

    expect(fixture.componentInstance.actionErrorKey()).toBe('errors.CANNOT_REVOKE_OWN_SUPER_ADMIN');
  });

  it('surfaces CANNOT_REMOVE_LAST_SUPER_ADMIN translated on a revoke error', async () => {
    const revokeRole = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { error: { code: 'CANNOT_REMOVE_LAST_SUPER_ADMIN' } },
          }),
      ),
    ) as unknown as AdminUsersApiService['revokeRole'];
    const { fixture } = await setup({ revokeRole });

    fixture.componentInstance.armRevoke('super_admin');
    fixture.componentInstance.confirmRevoke(ROW, 'super_admin');
    fixture.detectChanges();

    expect(fixture.componentInstance.actionErrorKey()).toBe('errors.CANNOT_REMOVE_LAST_SUPER_ADMIN');
    expect(fixture.nativeElement.textContent as string).toContain(
      'Bu oxirgi super admin',
    );
  });

  it('shows the teacher revoke warning next to the teacher role', async () => {
    const { fixture } = await setup({});
    fixture.detectChanges();

    const teacherItem = (fixture.nativeElement as HTMLElement).querySelector(
      'li[data-role="teacher"]',
    ) as HTMLElement;
    expect(teacherItem.textContent).toContain(
      "Oʻqituvchi rolini bekor qilish uning oʻqituvchi profilini ham tasdiqlanmagan holatga qaytaradi.",
    );
  });

  describe('cold cache (direct link / refresh — no single-item GET exists)', () => {
    it('walks a second list page and finds the target there', async () => {
      const otherRow: AdminUser = { ...ROW, id: 'user-other', email: 'other@example.com' };
      const getUsers = vi.fn((query: { cursor?: string }) => {
        if (!query.cursor) {
          return of({
            data: [otherRow],
            meta: { hasMore: true, nextCursor: 'cursor-2' },
          } satisfies AdminUsersResponse);
        }
        if (query.cursor === 'cursor-2') {
          return of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse);
        }
        throw new Error(`unexpected cursor ${query.cursor}`);
      }) as unknown as AdminUsersApiService['getUsers'];

      const { fixture } = await setup({ getUsers, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());

      expect(getUsers).toHaveBeenCalledTimes(2);
      expect(fixture.componentInstance.item()).toMatchObject({ id: 'user-1' });
    });

    it('shows the "could not be found" message once the list is exhausted', async () => {
      const getUsers = vi.fn(() =>
        of({ data: [], meta: { hasMore: false } } satisfies AdminUsersResponse),
      ) as unknown as AdminUsersApiService['getUsers'];

      const { fixture } = await setup({ getUsers, find: () => undefined });

      await vi.waitFor(() => expect(fixture.componentInstance.itemLoading()).toBe(false));
      fixture.detectChanges();

      expect(fixture.componentInstance.item()).toBeNull();
    });
  });
});
