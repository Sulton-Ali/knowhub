import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Report } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { ReportsStore } from './reports-store.service';

const ROW: Report = {
  id: 'report-1',
  reporterId: 'user-1',
  targetType: 'content',
  targetId: 'target-1',
  reason: 'spam',
  details: null,
  status: 'open',
  resolvedBy: null,
  resolvedAt: null,
  createdAt: '2026-08-04T10:00:00.000Z',
};

describe('ReportsStore', () => {
  it('finds a row by id after put()', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const store = TestBed.inject(ReportsStore);

    store.put([ROW]);

    expect(store.find('report-1')).toEqual(ROW);
    expect(store.find('does-not-exist')).toBeUndefined();
  });

  it('put() overwrites an existing entry with the same id', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const store = TestBed.inject(ReportsStore);
    store.put([ROW]);

    store.put([{ ...ROW, status: 'resolved' }]);

    expect(store.find('report-1')?.status).toBe('resolved');
  });
});
