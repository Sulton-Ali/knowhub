import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type { ContentListItem, TeacherPublicProfile } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TeacherApiService } from '../../api/teacher-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { TeacherProfileComponent } from './teacher-profile.component';

const t = translations.uz;
const TEACHER_ID = '0192b2e0-0000-7000-8000-000000000701';

function contentItem(overrides: Partial<ContentListItem> = {}): ContentListItem {
  return {
    id: '0192b2e0-0000-7000-8000-000000000702',
    type: 'post',
    categoryId: '0192b2e0-0000-7000-8000-000000000703',
    authorId: TEACHER_ID,
    coverMediaId: null,
    accessLevel: 'public',
    originalLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'Maqola',
    slug: 'maqola',
    summary: null,
    readingTimeMinutes: null,
    viewCount: 0,
    publishedAt: '2026-08-04T10:00:00.000Z',
    ...overrides,
  };
}

function profile(overrides: Partial<TeacherPublicProfile> = {}): TeacherPublicProfile {
  return {
    id: TEACHER_ID,
    firstName: 'Aziz',
    lastName: 'Rakhimov',
    displayName: 'Aziz Rakhimov',
    headline: 'Konstitutsiyaviy huquq o‘qituvchisi',
    avatarMediaId: null,
    followerCount: 12,
    content: { data: [], meta: { hasMore: false } },
    ...overrides,
  };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

async function setup(getById: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [TeacherProfileComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: of(convertToParamMap({ id: TEACHER_ID })),
          queryParamMap: of(convertToParamMap({})),
        },
      },
      { provide: TeacherApiService, useValue: { getById } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(TeacherProfileComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('TeacherProfileComponent — content cards', () => {
  it('renders a card grid for the published content', async () => {
    const getById = vi.fn(() =>
      of(profile({ content: { data: [contentItem()], meta: { hasMore: false } } })),
    );
    const { host } = await setup(getById);

    const cards = host.querySelectorAll('[data-testid="teacher-profile-content-card"]');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.textContent).toContain('Maqola');
  });

  it('shows the translation-fallback banner on a row that carries it', async () => {
    const getById = vi.fn(() =>
      of(
        profile({
          content: { data: [contentItem({ translationFallback: true })], meta: { hasMore: false } },
        }),
      ),
    );
    const { host } = await setup(getById);

    expect(host.textContent).toContain(t.content.translationFallback);
  });
});

describe('TeacherProfileComponent — empty state', () => {
  it('shows the centered empty state when the teacher has no published content', async () => {
    const getById = vi.fn(() => of(profile()));
    const { host } = await setup(getById);

    const empty = host.querySelector('[data-testid="teacher-profile-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain(t.teachers.noPublishedContent);
    expect(empty?.textContent).toContain(t.teachers.noPublishedContentHint);
  });
});

describe('TeacherProfileComponent — error state', () => {
  it('shows a translated error, never the raw code', async () => {
    const getById = vi.fn(() => apiError(404, 'NOT_FOUND'));
    const { host } = await setup(getById);

    expect(host.textContent).toContain(t.errors.NOT_FOUND);
    expect(host.textContent).not.toContain('NOT_FOUND');
  });
});
