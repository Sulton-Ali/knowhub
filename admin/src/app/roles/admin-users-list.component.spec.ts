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
    const getUsers = vi.fn((): ReturnType<AdminUsersApiService['getUsers']> =>
      of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);

    await vi.waitFor(() => expect(fixture.componentInstance.items().length).toBe(1));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain('teacher@example.com');

    const scroller = (fixture.nativeElement as HTMLElement).querySelector('[data-table-scroll]');
    expect(scroller?.className).toContain('overflow-x-auto');
    expect(scroller?.querySelector(':scope > div')?.className).toMatch(/min-w-\[/);

    // The email cell wraps (`break-words`) instead of clipping (`truncate`) — and, since
    // `overflow-wrap: break-word` alone does not shrink a flex item, `min-w-0` sits
    // directly on the span too, not just its flex-row parent (review finding, MAJOR: a
    // `break-words`-only span with no natural break point, e.g. an email with no hyphen,
    // grew past its grid cell and overlapped the Name column instead of wrapping).
    const emailSpan = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-user-id="user-1"] > div:first-child > span:last-child',
    );
    expect(emailSpan?.className).toContain('break-words');
    expect(emailSpan?.className).toContain('min-w-0');
    expect(emailSpan?.className).not.toContain('truncate');
  });

  it('re-fetches filtered by role when the filter changes', async () => {
    const getUsers = vi.fn((): ReturnType<AdminUsersApiService['getUsers']> =>
      of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(1));
    expect(getUsers).toHaveBeenNthCalledWith(1, {
      role: undefined,
      status: undefined,
      q: undefined,
    });

    fixture.componentInstance.onRoleFilterChange('teacher');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
    expect(getUsers).toHaveBeenNthCalledWith(2, {
      role: 'teacher',
      status: undefined,
      q: undefined,
    });
  });

  it('re-fetches filtered by account status when the status filter changes, resetting pagination', async () => {
    const getUsers = vi.fn((): ReturnType<AdminUsersApiService['getUsers']> =>
      of({ data: [ROW], meta: { hasMore: true, nextCursor: 'c1' } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(1));
    expect(fixture.componentInstance.hasMore()).toBe(true);

    fixture.componentInstance.onStatusFilterChange('suspended');
    fixture.detectChanges();

    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
    expect(getUsers).toHaveBeenNthCalledWith(2, {
      role: undefined,
      status: 'suspended',
      q: undefined,
    });
    expect(fixture.componentInstance.items().length).toBe(1);
  });

  it('combines role, status and q filters in one request', async () => {
    const getUsers = vi.fn((): ReturnType<AdminUsersApiService['getUsers']> =>
      of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(1));

    fixture.componentInstance.onRoleFilterChange('teacher');
    fixture.componentInstance.onStatusFilterChange('active');
    fixture.componentInstance.searchForm.controls.q.setValue('teach');
    fixture.componentInstance.onSearch();
    fixture.detectChanges();

    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(4));
    expect(getUsers).toHaveBeenNthCalledWith(4, {
      role: 'teacher',
      status: 'active',
      q: 'teach',
    });
  });

  it('includes the current status filter on loadMore()', async () => {
    const getUsers = vi.fn((query: { cursor?: string }) => {
      if (!query.cursor) {
        return of({
          data: [ROW],
          meta: { hasMore: true, nextCursor: 'cursor-2' },
        } satisfies AdminUsersResponse);
      }
      return of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse);
    }) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(1));

    fixture.componentInstance.onStatusFilterChange('deleted');
    fixture.detectChanges();
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));

    fixture.componentInstance.loadMore();
    fixture.detectChanges();

    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(3));
    expect(getUsers).toHaveBeenNthCalledWith(3, {
      role: undefined,
      status: 'deleted',
      q: undefined,
      cursor: 'cursor-2',
    });
  });

  it('re-fetches with the trimmed search query on search submit', async () => {
    const getUsers = vi.fn((): ReturnType<AdminUsersApiService['getUsers']> =>
      of({ data: [ROW], meta: { hasMore: false } } satisfies AdminUsersResponse),
    ) as unknown as AdminUsersApiService['getUsers'];
    const fixture = await setup(getUsers);
    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(1));

    fixture.componentInstance.searchForm.controls.q.setValue('  teach  ');
    fixture.componentInstance.onSearch();
    fixture.detectChanges();

    await vi.waitFor(() => expect(getUsers).toHaveBeenCalledTimes(2));
    expect(getUsers).toHaveBeenNthCalledWith(2, {
      role: undefined,
      status: undefined,
      q: 'teach',
    });
  });

  it('shows the empty state when there are no users', async () => {
    const getUsers = vi.fn((): ReturnType<AdminUsersApiService['getUsers']> =>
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
