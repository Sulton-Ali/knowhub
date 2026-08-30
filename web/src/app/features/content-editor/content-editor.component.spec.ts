import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import type { ContentAuthoringDetailResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContentAuthoringApiService } from '../../api/content-authoring-api.service';
import { MediaApiService } from '../../api/media-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { ContentEditorComponent } from './content-editor.component';

const t = translations.uz;

const CONTENT_ID = '0192b2e0-0000-7000-8000-000000000d01';

// `ContentLatestReview` is not re-exported from `@knowhub/contracts`'s index (only
// `ContentAuthoringDetailResponse` is) — derived here rather than widening the package's
// public surface, which is outside this task's file scope (flagged in the task report).
type ContentLatestReview = NonNullable<ContentAuthoringDetailResponse['latestReview']>;

const VALID_DOC = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body' }] }],
};

function detailFixture(
  overrides: Partial<ContentAuthoringDetailResponse> = {},
): ContentAuthoringDetailResponse {
  return {
    id: CONTENT_ID,
    type: 'post',
    status: 'draft',
    categoryId: '0192b2e0-0000-7000-8000-000000000d02',
    authorId: 'author-1',
    coverMediaId: null,
    videoProvider: null,
    videoUrl: null,
    videoId: null,
    videoDurationSeconds: null,
    accessLevel: 'public',
    originalLocale: 'uz',
    readingTimeMinutes: null,
    viewCount: 0,
    publishedAt: null,
    createdAt: '2026-08-04T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
    translations: [
      { locale: 'uz', title: 'Sarlavha', slug: 'sarlavha', summary: null, bodyJson: VALID_DOC },
    ],
    latestReview: null,
    ...overrides,
  };
}

async function setup(
  detail: ContentAuthoringDetailResponse,
  getById = vi.fn(() => of(detail)),
  upsertTranslation: ReturnType<typeof vi.fn> = vi.fn(() => of(detail)),
) {
  const navigate = vi.fn(async () => true);

  await TestBed.configureTestingModule({
    imports: [ContentEditorComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ id: CONTENT_ID }) } },
      },
      { provide: Router, useValue: { navigate } },
      { provide: ContentAuthoringApiService, useValue: { getById, upsertTranslation } },
      // The rich-text editor injects this to run image uploads, never triggered here.
      { provide: MediaApiService, useValue: {} },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ContentEditorComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.detail()).not.toBeNull());
  fixture.detectChanges();
  return {
    fixture,
    host: fixture.nativeElement as HTMLElement,
    getById,
    upsertTranslation,
    navigate,
  };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('ContentEditorComponent — rejection banner', () => {
  it('shows the decision label, reason and date for a rejected item', async () => {
    const review: ContentLatestReview = {
      decision: 'rejected',
      reason: 'The introduction misstates the constitutional article.',
      createdAt: '2026-08-20T12:00:00.000Z',
    };
    const { host } = await setup(detailFixture({ status: 'rejected', latestReview: review }));

    const banner = host.querySelector('[data-testid="content-editor-rejection-banner"]');
    expect(banner).not.toBeNull();
    expect(
      host.querySelector('[data-testid="content-editor-rejection-decision"]')?.textContent?.trim(),
    ).toBe(t.contentEditor.latestReview.decision.rejected);
    expect(
      host.querySelector('[data-testid="content-editor-rejection-reason"]')?.textContent?.trim(),
    ).toBe(review.reason);
  });

  it('labels a changes_requested decision distinctly from a hard rejection', async () => {
    const review: ContentLatestReview = {
      decision: 'changes_requested',
      reason: 'Please add a source citation for the second claim.',
      createdAt: '2026-08-21T09:00:00.000Z',
    };
    const { host } = await setup(detailFixture({ status: 'rejected', latestReview: review }));

    expect(
      host.querySelector('[data-testid="content-editor-rejection-decision"]')?.textContent?.trim(),
    ).toBe(t.contentEditor.latestReview.decision.changes_requested);
  });

  it('shows no banner for a draft item, even with a stale approved latestReview', async () => {
    const review: ContentLatestReview = {
      decision: 'approved',
      reason: null,
      createdAt: '2026-08-15T09:00:00.000Z',
    };
    const { host } = await setup(detailFixture({ status: 'draft', latestReview: review }));

    expect(host.querySelector('[data-testid="content-editor-rejection-banner"]')).toBeNull();
  });

  it('loads a rejected item into the editor instead of refusing it as not-draft', async () => {
    const review: ContentLatestReview = {
      decision: 'rejected',
      reason: 'Fix the broken link in paragraph two.',
      createdAt: '2026-08-22T09:00:00.000Z',
    };
    const { fixture, host } = await setup(
      detailFixture({ status: 'rejected', latestReview: review }),
    );

    expect(fixture.componentInstance.loadErrorKey()).toBeNull();
    expect(host.querySelector('input[formcontrolname="title"]')).not.toBeNull();
  });
});

describe('ContentEditorComponent — rejected --> draft reopen on write', () => {
  it('persists a write against a rejected item and drops the banner once the refetch shows draft', async () => {
    const review: ContentLatestReview = {
      decision: 'rejected',
      reason: 'Fix the typo in the first paragraph.',
      createdAt: '2026-08-20T09:00:00.000Z',
    };
    const rejected = detailFixture({ status: 'rejected', latestReview: review });
    const reopened = detailFixture({
      status: 'draft',
      latestReview: review,
      translations: [
        {
          locale: 'uz',
          title: 'Updated title',
          slug: 'sarlavha',
          summary: null,
          bodyJson: VALID_DOC,
        },
      ],
    });

    const getById = vi.fn().mockReturnValueOnce(of(rejected)).mockReturnValueOnce(of(reopened));
    const upsertTranslation = vi.fn(() => of(reopened));
    const { fixture, host } = await setup(rejected, getById, upsertTranslation);

    expect(host.querySelector('[data-testid="content-editor-rejection-banner"]')).not.toBeNull();

    const titleInput = host.querySelector<HTMLInputElement>('input[formcontrolname="title"]');
    expect(titleInput).not.toBeNull();
    titleInput!.value = 'Updated title';
    titleInput!.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // `switchLocale` awaits `autosave.flush()` first — the same trigger a real locale-tab
    // click uses, so this drives the WRITE path without waiting out the real debounce.
    await fixture.componentInstance.switchLocale('ru');
    fixture.detectChanges();

    expect(upsertTranslation).toHaveBeenCalledWith(
      CONTENT_ID,
      'uz',
      expect.objectContaining({ title: 'Updated title' }),
    );
    expect(fixture.componentInstance.detail()?.status).toBe('draft');
    expect(host.querySelector('[data-testid="content-editor-rejection-banner"]')).toBeNull();
  });
});
