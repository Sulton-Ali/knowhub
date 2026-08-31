import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { PathMineItem, PathMineResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PathsAuthoringApiService } from '../../api/paths-authoring-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { PathsMineComponent } from './paths-mine.component';

const t = translations.uz;

function mineItem(overrides: Partial<PathMineItem> = {}): PathMineItem {
  return {
    id: '0192b2e0-0000-7000-8000-000000000p01',
    authorId: 'author-1',
    categoryId: '0192b2e0-0000-7000-8000-000000000c00',
    status: 'in_review',
    coverMediaId: null,
    accessLevel: 'public',
    publishedAt: null,
    createdAt: '2026-08-04T10:00:00.000Z',
    translations: [
      { locale: 'uz', title: 'Frontend asoslari', slug: 'frontend-asoslari', description: null },
    ],
    latestReview: null,
    items: [],
    ...overrides,
  };
}

function page(
  items: PathMineItem[],
  meta: PathMineResponse['meta'] = { hasMore: false },
): PathMineResponse {
  return { data: items, meta };
}

async function setup(listMine: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [PathsMineComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      ...provideKnowhubI18n(),
      { provide: PathsAuthoringApiService, useValue: { listMine } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(PathsMineComponent);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, listMine };
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('PathsMineComponent — rejection banner', () => {
  it('shows the decision label, reason and date for a rejected row', async () => {
    const row = mineItem({
      status: 'rejected',
      latestReview: {
        decision: 'rejected',
        reason: 'The items list is empty.',
        createdAt: '2026-08-20T12:00:00.000Z',
      },
    });
    const listMine = vi.fn(() => of(page([row])));
    const { host } = await setup(listMine);

    const banner = host.querySelector('[data-testid="path-builder-mine-rejection-banner"]');
    expect(banner).not.toBeNull();
    expect(
      host
        .querySelector('[data-testid="path-builder-mine-rejection-decision"]')
        ?.textContent?.trim(),
    ).toBe(t.pathBuilder.latestReview.decision.rejected);
    expect(
      host.querySelector('[data-testid="path-builder-mine-rejection-reason"]')?.textContent?.trim(),
    ).toBe('The items list is empty.');
  });

  it('labels a changes_requested decision distinctly from a hard rejection', async () => {
    const row = mineItem({
      status: 'rejected',
      latestReview: {
        decision: 'changes_requested',
        reason: 'Add at least one required item.',
        createdAt: '2026-08-21T09:00:00.000Z',
      },
    });
    const listMine = vi.fn(() => of(page([row])));
    const { host } = await setup(listMine);

    expect(
      host
        .querySelector('[data-testid="path-builder-mine-rejection-decision"]')
        ?.textContent?.trim(),
    ).toBe(t.pathBuilder.latestReview.decision.changes_requested);
  });

  it('shows no banner for a published row, even with a stale approved latestReview', async () => {
    const row = mineItem({
      status: 'published',
      latestReview: {
        decision: 'approved',
        reason: null,
        createdAt: '2026-08-15T09:00:00.000Z',
      },
    });
    const listMine = vi.fn(() => of(page([row])));
    const { host } = await setup(listMine);

    expect(host.querySelector('[data-testid="path-builder-mine-rejection-banner"]')).toBeNull();
  });
});

describe('PathsMineComponent — edit link visibility', () => {
  it('shows an edit link for a draft row', async () => {
    const row = mineItem({ status: 'draft' });
    const listMine = vi.fn(() => of(page([row])));
    const { host } = await setup(listMine);

    expect(host.querySelector('a[href$="/edit"]')).not.toBeNull();
  });

  it('hides the edit link for a published row', async () => {
    const row = mineItem({ status: 'published' });
    const listMine = vi.fn(() => of(page([row])));
    const { host } = await setup(listMine);

    expect(host.querySelector('a[href$="/edit"]')).toBeNull();
  });
});

describe('PathsMineComponent — empty state and pagination', () => {
  it('shows the empty state when there are no rows', async () => {
    const listMine = vi.fn(() => of(page([])));
    const { host } = await setup(listMine);

    const empty = host.querySelector('[data-testid="path-builder-mine-empty"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain(t.pathBuilder.mine.empty);
    expect(empty?.textContent).toContain(t.pathBuilder.mine.emptyHint);
  });

  it('loads more rows on click, appends them, and passes the returned cursor forward', async () => {
    const rowA = mineItem({ id: '0192b2e0-0000-7000-8000-0000000000a1' });
    const rowB = mineItem({ id: '0192b2e0-0000-7000-8000-0000000000b2' });
    const listMine = vi
      .fn()
      .mockReturnValueOnce(of(page([rowA], { hasMore: true, nextCursor: 'cursor-1' })))
      .mockReturnValueOnce(of(page([rowB], { hasMore: false })));
    const { fixture, host } = await setup(listMine);

    expect(host.querySelectorAll('[data-testid="path-builder-mine-row"]')).toHaveLength(1);
    const button = host.querySelector<HTMLButtonElement>(
      '[data-testid="path-builder-mine-load-more"]',
    );
    expect(button).not.toBeNull();

    button!.click();
    await vi.waitFor(() => expect(fixture.componentInstance.items()).toHaveLength(2));
    fixture.detectChanges();

    expect(listMine).toHaveBeenCalledTimes(2);
    expect(listMine).toHaveBeenNthCalledWith(2, { cursor: 'cursor-1' });
    expect(host.querySelectorAll('[data-testid="path-builder-mine-row"]')).toHaveLength(2);
    expect(host.querySelector('[data-testid="path-builder-mine-load-more"]')).toBeNull();
  });
});
