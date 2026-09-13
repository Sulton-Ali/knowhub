import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ModerationQueueItem } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { ModerationQueueStore } from './moderation-queue-store.service';

const ROW: ModerationQueueItem = {
  targetType: 'content',
  targetId: 'c1',
  title: 'A content submission',
  locale: 'uz',
  authorId: 'author-1',
  author: { id: 'author-1', displayName: 'Author One' },
  submittedAt: '2026-08-04T10:00:00.000Z',
  revisionNo: null,
};

describe('ModerationQueueStore', () => {
  it('finds a row by targetType + targetId after put()', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const store = TestBed.inject(ModerationQueueStore);

    store.put([ROW]);

    expect(store.find('content', 'c1')).toEqual(ROW);
    expect(store.find('test', 'c1')).toBeUndefined();
    expect(store.find('content', 'does-not-exist')).toBeUndefined();
  });

  it('remove() clears exactly the given entry', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const store = TestBed.inject(ModerationQueueStore);
    store.put([ROW]);

    store.remove('content', 'c1');

    expect(store.find('content', 'c1')).toBeUndefined();
  });
});
