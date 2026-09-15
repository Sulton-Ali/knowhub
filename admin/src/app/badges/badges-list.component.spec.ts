import type { DialogRef } from '@angular/cdk/dialog';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminBadgesResponse, BadgeDefinition } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { KhDialogService } from '../shared/dialog/kh-dialog.service';
import { BadgeFormDialogComponent } from './badge-form-dialog.component';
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

function fakeDialogRef(result: unknown): DialogRef<unknown, unknown> {
  return { closed: of(result) } as unknown as DialogRef<unknown, unknown>;
}

async function setup(
  getBadges: BadgesApiService['getBadges'],
  dialog: { open: (...args: unknown[]) => DialogRef<unknown, unknown> },
) {
  await TestBed.configureTestingModule({
    imports: [BadgesListComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: BadgesApiService, useValue: { getBadges } },
      { provide: KhDialogService, useValue: dialog as unknown as KhDialogService },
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
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup(getBadges, { open });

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
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup(getBadges, { open });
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
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup(getBadges, { open });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Hozircha nishon yoʻq.');
    expect(text).toContain(
      'Talabalarni mukofotlashni boshlash uchun birinchi nishoningizni yarating.',
    );
  });

  it('clicking the header "Add badge" button opens BadgeFormDialogComponent in create mode with disableClose', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup(getBadges, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    // `[khActions]` is `kh-page-header`'s projection slot (`page-header.component.ts`) —
    // the attribute survives content projection onto the real DOM node, so it is a stable
    // way to find the header's own action button regardless of its label text.
    const addButton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[khActions]',
    );
    addButton?.click();

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(BadgeFormDialogComponent, {
      data: { mode: 'create' },
      disableClose: true,
    });
  });

  it("clicking a row's Edit button opens BadgeFormDialogComponent in edit mode with that row as data", async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup(getBadges, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const row = (fixture.nativeElement as HTMLElement).querySelector(
      `[data-badge-id="${BADGE.id}"]`,
    );
    row?.querySelector<HTMLButtonElement>('button')?.click();

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(BadgeFormDialogComponent, {
      data: { mode: 'edit', badge: BADGE },
      disableClose: true,
    });
  });

  it('reloads the list when the dialog closes with a truthy result', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const open = vi.fn(() => fakeDialogRef(true));
    const fixture = await setup(getBadges, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    expect(getBadges).toHaveBeenCalledTimes(1);

    fixture.componentInstance.openCreate();

    await vi.waitFor(() => expect(getBadges).toHaveBeenCalledTimes(2));
  });

  it('does not reload the list when the dialog closes without a result (Cancel or the close button — disableClose: true means Escape does not close it)', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup(getBadges, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    expect(getBadges).toHaveBeenCalledTimes(1);

    fixture.componentInstance.openCreate();

    expect(getBadges).toHaveBeenCalledTimes(1);
  });

  it('renders the row action as BTN_SECONDARY (Edit), matching the owner-ruled button mapping', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup(getBadges, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const row = (fixture.nativeElement as HTMLElement).querySelector(
      `[data-badge-id="${BADGE.id}"]`,
    );
    const editButton = row?.querySelector('button');
    expect(editButton?.className).toContain('border-[var(--kh-color-border-strong)]');
    expect(editButton?.className).not.toContain('bg-[var(--kh-color-accent)]');
  });
});
