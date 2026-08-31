import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ContentAuthoringItem, ContentMineResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContentAuthoringApiService } from '../../api/content-authoring-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { ContentMineComponent } from './content-mine.component';

const t = translations.uz;

function mineItem(overrides: Partial<ContentAuthoringItem> = {}): ContentAuthoringItem {
  return {
    id: '0192b2e0-0000-7000-8000-000000000d01',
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
      { locale: 'uz', title: 'Fotosintez asoslari', slug: 'fotosintez', summary: null },
    ],
    ...overrides,
  };
}

function page(items: ContentAuthoringItem[]): ContentMineResponse {
  return { data: items, meta: { hasMore: false } };
}

async function setup(listMine: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [ContentMineComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      { provide: ContentAuthoringApiService, useValue: { listMine } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ContentMineComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, listMine };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('ContentMineComponent — rendering rows from the mocked service', () => {
  it('renders a row per item, with its original-locale title', async () => {
    const rowA = mineItem({
      id: '0192b2e0-0000-7000-8000-0000000000a1',
      translations: [{ locale: 'uz', title: 'Birinchi maqola', slug: 'a', summary: null }],
    });
    const rowB = mineItem({
      id: '0192b2e0-0000-7000-8000-0000000000b2',
      translations: [{ locale: 'uz', title: 'Ikkinchi maqola', slug: 'b', summary: null }],
    });
    const listMine = vi.fn(() => of(page([rowA, rowB])));
    const { host } = await setup(listMine);

    const rows = host.querySelectorAll('[data-testid="content-mine-row"]');
    expect(rows).toHaveLength(2);
    expect(host.textContent).toContain('Birinchi maqola');
    expect(host.textContent).toContain('Ikkinchi maqola');
    expect(listMine).toHaveBeenCalledWith({ limit: 50 });
  });
});

describe('ContentMineComponent — empty state', () => {
  it('shows the empty-state testid, heading and hint text when there are no rows', async () => {
    const listMine = vi.fn(() => of(page([])));
    const { host } = await setup(listMine);

    const empty = host.querySelector('[data-testid="content-mine-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain(t.contentEditor.mineEmpty);
    expect(empty?.textContent).toContain(t.contentEditor.mineEmptyHint);
  });
});

describe('ContentMineComponent — rejected row', () => {
  // `ContentAuthoringItem` (the `GET /content/mine` row schema, `content.ts`) carries no
  // `latestReview` field — unlike `LibraryMineItem`/`PathMineItem`, only the single-item
  // `GET /content/mine/{id}` detail response does (`ContentEditorComponent#rejectionBanner`).
  // So this list has no decision/reason/date banner to assert on; a rejected row's only
  // observable behavior is its status chip label and that the edit affordance stays open
  // (`rejected` is one of the two editable statuses, same as `draft`).
  it('labels a rejected row with the rejected status and keeps its edit link', async () => {
    const row = mineItem({ status: 'rejected' });
    const listMine = vi.fn(() => of(page([row])));
    const { host } = await setup(listMine);

    const rowEl = host.querySelector('[data-testid="content-mine-row"]');
    expect(rowEl?.textContent).toContain(t.contentEditor.status.rejected);
    expect(rowEl?.querySelector(`a[href$="/${row.id}/edit"]`)).not.toBeNull();
  });
});

describe('ContentMineComponent — edit and new-draft affordances', () => {
  it('points "new draft" at /author/content/new', async () => {
    const listMine = vi.fn(() => of(page([])));
    const { host } = await setup(listMine);

    const newDraftLink = host.querySelector('a[href="/author/content/new"]');
    expect(newDraftLink).not.toBeNull();
    expect(newDraftLink?.textContent?.trim()).toBe(t.contentEditor.newDraft);
  });

  it('shows an edit link for a draft row, pointing at its own edit route', async () => {
    const row = mineItem({ status: 'draft', id: '0192b2e0-0000-7000-8000-000000000d09' });
    const listMine = vi.fn(() => of(page([row])));
    const { host } = await setup(listMine);

    const editLink = host.querySelector<HTMLAnchorElement>(
      `a[href="/author/content/${row.id}/edit"]`,
    );
    expect(editLink).not.toBeNull();
    expect(editLink?.textContent?.trim()).toBe(t.contentEditor.editLink);
  });

  it('hides the edit link for a published row', async () => {
    const row = mineItem({ status: 'published' });
    const listMine = vi.fn(() => of(page([row])));
    const { host } = await setup(listMine);

    expect(host.querySelector('a[href$="/edit"]')).toBeNull();
  });
});
