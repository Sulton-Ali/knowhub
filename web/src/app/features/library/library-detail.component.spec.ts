import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type { LibraryDetailResponse } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { LibraryApiService } from '../../api/library-api.service';
import { AuthSessionService } from '../../auth/auth-session.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { LibraryDetailComponent } from './library-detail.component';
import { ReportButtonComponent } from '../reports/report-button.component';

const mockDetail: LibraryDetailResponse = {
  id: '0192b2e0-0000-7000-8000-000000000020',
  itemType: 'article',
  categoryId: '0192b2e0-0000-7000-8000-000000000002',
  submittedBy: '0192b2e0-0000-7000-8000-000000000003',
  url: 'https://example.com/resource',
  sourceName: null,
  authorName: null,
  publishedYear: null,
  contentLocale: null,
  locale: 'uz',
  translationFallback: false,
  title: 'A useful resource',
  description: 'Description.',
  lastCheckedAt: null,
  isReachable: null,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
};

const SIGNED_IN = {
  user: { id: 'u1', email: 'reader@example.com', name: 'Reader', emailVerified: true },
};

async function setupWithSession(session: unknown) {
  const getById = vi.fn().mockReturnValue(of(mockDetail));

  await TestBed.configureTestingModule({
    imports: [LibraryDetailComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: of(convertToParamMap({ id: mockDetail.id })),
          queryParamMap: of(convertToParamMap({})),
        },
      },
      { provide: LibraryApiService, useValue: { getById } },
      { provide: AuthSessionService, useValue: { session: () => session } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;

  const fixture = TestBed.createComponent(LibraryDetailComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.item()).not.toBeNull());
  fixture.detectChanges();
  return fixture;
}

describe('LibraryDetailComponent — report affordance', () => {
  it('passes the library item id and target type to the report button when signed in', async () => {
    const fixture = await setupWithSession(SIGNED_IN);

    const reportButton = fixture.debugElement.query(By.directive(ReportButtonComponent));
    expect(reportButton).not.toBeNull();
    expect(reportButton.componentInstance.targetType()).toBe('library_item');
    expect(reportButton.componentInstance.targetId()).toBe(mockDetail.id);
    expect(
      fixture.nativeElement.querySelector('[data-testid="report-button-trigger"]'),
    ).not.toBeNull();
  });

  it('shows no report trigger when signed out', async () => {
    const fixture = await setupWithSession(null);

    expect(fixture.nativeElement.querySelector('[data-testid="report-button-trigger"]')).toBeNull();
  });
});
