import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AdminUser } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { AdminUsersStore } from './admin-users-store.service';

const ROW: AdminUser = {
  id: 'user-1',
  email: 'a@example.com',
  name: 'A',
  firstName: 'A',
  lastName: 'One',
  status: 'active',
  roles: ['student'],
  createdAt: '2026-08-04T10:00:00.000Z',
};

describe('AdminUsersStore', () => {
  it('finds a row by id after put()', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const store = TestBed.inject(AdminUsersStore);

    store.put([ROW]);

    expect(store.find('user-1')).toEqual(ROW);
    expect(store.find('does-not-exist')).toBeUndefined();
  });

  it('put() overwrites an existing entry with the same id', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const store = TestBed.inject(AdminUsersStore);
    store.put([ROW]);

    store.put([{ ...ROW, roles: ['student', 'teacher'] }]);

    expect(store.find('user-1')?.roles).toEqual(['student', 'teacher']);
  });
});
