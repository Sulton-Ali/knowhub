import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { TeacherApplication } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { TeacherApplicationsStore } from './teacher-applications-store.service';

const ROW: TeacherApplication = {
  id: 'app-1',
  userId: 'user-1',
  applicant: { id: 'user-1', displayName: 'User One' },
  motivation: 'motivation text',
  credentials: 'credentials text',
  subjectIds: [],
  status: 'pending',
  reviewedBy: null,
  reviewedAt: null,
  reason: null,
  createdAt: '2026-08-04T10:00:00.000Z',
};

describe('TeacherApplicationsStore', () => {
  it('finds a row by id after put()', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const store = TestBed.inject(TeacherApplicationsStore);

    store.put([ROW]);

    expect(store.find('app-1')).toEqual(ROW);
    expect(store.find('does-not-exist')).toBeUndefined();
  });

  it('put() overwrites an existing entry with the same id', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const store = TestBed.inject(TeacherApplicationsStore);
    store.put([ROW]);

    store.put([{ ...ROW, status: 'verified' }]);

    expect(store.find('app-1')?.status).toBe('verified');
  });
});
