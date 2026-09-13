import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminBadgesResponse, BadgeDefinition } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { BadgesApiService } from './badges-api.service';
import { BadgesListComponent } from './badges-list.component';

const BADGE: BadgeDefinition = {
  id: '0192b2e0-0000-7000-8000-0000000000f1',
  slug: 'first-pass',
  kind: 'automatic',
  iconMediaId: null,
  rule: { type: 'tests_passed', count: 1 },
  pointsReward: 10,
  isActive: false,
  locale: 'uz',
  translationFallback: false,
  name: 'Birinchi oʻtish',
  description: 'Birinchi testdan oʻting',
};

async function setup(getBadges: BadgesApiService['getBadges']) {
  await TestBed.configureTestingModule({
    imports: [BadgesListComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: BadgesApiService, useValue: { getBadges } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(BadgesListComponent);
  fixture.detectChanges();
  return fixture;
}

describe('BadgesListComponent', () => {
  it('renders rows returned by GET /admin/badges, including an inactive one', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const fixture = await setup(getBadges);

    await vi.waitFor(() => expect(fixture.componentInstance.items().length).toBe(1));
    fixture.detectChanges();

    expect(getBadges).toHaveBeenCalledWith({}, 'uz');
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Birinchi oʻtish');

    const scroller = (fixture.nativeElement as HTMLElement).querySelector('[data-table-scroll]');
    expect(scroller?.className).toContain('overflow-x-auto');
    expect(scroller?.querySelector(':scope > div')?.className).toMatch(/min-w-\[/);
  });

  it('loads the next cursor page on loadMore()', async () => {
    const getBadges = vi.fn((query: { cursor?: string }) => {
      if (!query.cursor) {
        return of({
          data: [BADGE],
          meta: { hasMore: true, nextCursor: 'cursor-2' },
        } satisfies AdminBadgesResponse);
      }
      return of({
        data: [{ ...BADGE, id: 'badge-2' }],
        meta: { hasMore: false },
      } satisfies AdminBadgesResponse);
    }) as unknown as BadgesApiService['getBadges'];
    const fixture = await setup(getBadges);
    await vi.waitFor(() => expect(fixture.componentInstance.hasMore()).toBe(true));

    fixture.componentInstance.loadMore();
    fixture.detectChanges();

    await vi.waitFor(() => expect(fixture.componentInstance.items().length).toBe(2));
    expect(getBadges).toHaveBeenNthCalledWith(2, { cursor: 'cursor-2' }, 'uz');
  });

  it('shows the empty state when there are no badges', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const fixture = await setup(getBadges);

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Hozircha nishon yoʻq.');
    expect(text).toContain(
      'Talabalarni mukofotlashni boshlash uchun birinchi nishoningizni yarating.',
    );
  });
});
