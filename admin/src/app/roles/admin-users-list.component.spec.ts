import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminUser, AdminUsersResponse } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { AdminUsersApiService } from './admin-users-api.service';
import { AdminUsersListComponent } from './admin-users-list.component';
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

async function setup(getUsers: AdminUsersApiService['getUsers']) {
  await TestBed.configureTestingModule({
    imports: [AdminUsersListComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: AdminUsersApiService, useValue: { getUsers } },
      AdminUsersStore,
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(AdminUsersListComponent);
  fixture.detectChanges();
  return fixture;
}

describe('AdminUsersListComponent', () => {
  it('renders rows returned by GET /admin/users', async () => {
    const getUsers = vi.fn(
      (): ReturnType<AdminUsersApiService['getUsers']> =>
        of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);

    await vi.waitFor(() => expect(fixture.componentInstance.items().length).toBe(1));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain('teacher@example.com');
  });

  it('re-fetches filtered by role when the filter changes', async () => {
    const getUsers = vi.fn(
      (): ReturnType<AdminUsersApiService['getUsers']> =>
        of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(1));
    expect(getUsers).toHaveBeenNthCalledWith(1, { role: undefined, q: undefined });

    fixture.componentInstance.onRoleFilterChange('teacher');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
    expect(getUsers).toHaveBeenNthCalledWith(2, { role: 'teacher', q: undefined });
  });

  it('re-fetches with the trimmed search query on search submit', async () => {
    const getUsers = vi.fn(
      (): ReturnType<AdminUsersApiService['getUsers']> =>
        of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(1));

    fixture.componentInstance.searchForm.controls.q.setValue('  teach  ');
    fixture.componentInstance.onSearch();
    fixture.detectChanges();

    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
    expect(getUsers).toHaveBeenNthCalledWith(2, { role: undefined, q: 'teach' });
  });

  it('shows the empty state when there are no users', async () => {
    const getUsers = vi.fn(
      (): ReturnType<AdminUsersApiService['getUsers']> =>
        of({ data: [], meta: { hasMore: false } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain(
      'Bu filtrga mos foydalanuvchi yoʻq.',
    );
  });
});
