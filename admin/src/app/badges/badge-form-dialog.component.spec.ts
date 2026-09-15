import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminBadgesResponse, AdminCategoryRow, BadgeDefinition } from '@knowhub/contracts';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { TaxonomyApiService } from '../taxonomy/taxonomy-api.service';
import { BadgeFormDialogComponent, type BadgeFormDialogData } from './badge-form-dialog.component';
import { BadgesApiService } from './badges-api.service';

const BADGE: BadgeDefinition = {
  id: '0192b2e0-0000-7000-8000-0000000000f9',
  slug: 'first-pass',
  kind: 'automatic',
  iconMediaId: null,
  rule: { type: 'tests_passed', count: 1 },
  pointsReward: 10,
  isActive: true,
  locale: 'uz',
  translationFallback: false,
  name: 'Birinchi (uz)',
  description: 'Tavsif (uz)',
};

async function setup(
  data: BadgeFormDialogData,
  api: Partial<BadgesApiService> = {},
  taxonomy: Partial<TaxonomyApiService> = {},
) {
  const close = vi.fn();
  // `DialogShellComponent` binds its `<h2>` id straight to `dialogRef.config.ariaLabelledBy`
  // (`dialog-shell.component.ts`) — a real `Dialog.open` always sets `config`, so this fake
  // must too or the shell throws reading `.ariaLabelledBy` off `undefined`.
  const config = { ariaLabelledBy: 'test-dialog-title' };
  await TestBed.configureTestingModule({
    imports: [BadgeFormDialogComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      {
        provide: BadgesApiService,
        useValue: {
          getBadges: api.getBadges ?? vi.fn(() => of({ data: [], meta: { hasMore: false } })),
          createBadge: api.createBadge ?? vi.fn(),
          patchBadge: api.patchBadge ?? vi.fn(),
          deleteBadge: api.deleteBadge ?? vi.fn(),
        },
      },
      {
        provide: TaxonomyApiService,
        useValue: {
          getAdminCategories:
            taxonomy.getAdminCategories ??
            vi.fn((): ReturnType<TaxonomyApiService['getAdminCategories']> => of([])),
        },
      },
      { provide: DIALOG_DATA, useValue: data },
      { provide: DialogRef, useValue: { close, config } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(BadgeFormDialogComponent);
  fixture.detectChanges();
  // `TranslocoPipe` resolves its first value asynchronously — poll rather than assert
  // straight after the initial `detectChanges()` (same reason `tag-form-dialog.component
  // .spec.ts` polls).
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('h2')?.textContent?.trim(),
    ).not.toBe('');
  });
  return { fixture, close };
}

function query<T extends Element>(
  fixture: { nativeElement: HTMLElement },
  selector: string,
): T | null {
  return fixture.nativeElement.querySelector<T>(selector);
}

describe('BadgeFormDialogComponent', () => {
  it('create mode: starts with a blank form, ready immediately (no async load)', async () => {
    const { fixture } = await setup({ mode: 'create' });

    expect(fixture.componentInstance.loading()).toBe(false);
    expect(fixture.componentInstance.form.controls.slug.value).toBe('');
    expect(fixture.componentInstance.form.controls.kind.value).toBe('manual');
    expect(query(fixture, '[data-kh-badge-save]')).not.toBeNull();
  });

  it('submit() creates a badge with only complete (name+description) locales, and closes with true', async () => {
    const createBadge = vi.fn(() => of(BADGE));
    const { fixture, close } = await setup({ mode: 'create' }, { createBadge });

    const form = fixture.componentInstance.form;
    form.controls.slug.setValue('first-pass');
    form.controls.kind.setValue('automatic');
    form.controls.ruleType.setValue('tests_passed');
    form.controls.ruleCount.setValue(1);
    fixture.componentInstance.translationGroup('uz').controls.name.setValue('Birinchi');
    fixture.componentInstance.translationGroup('uz').controls.description.setValue('Tavsif');
    // en has a name but no description — must be dropped, not sent half-filled.
    fixture.componentInstance.translationGroup('en').controls.name.setValue('First');

    fixture.componentInstance.submit();

    await vi.waitFor(() => expect(createBadge).toHaveBeenCalledTimes(1));
    expect(createBadge).toHaveBeenCalledWith(
      {
        slug: 'first-pass',
        kind: 'automatic',
        iconMediaId: undefined,
        rule: { type: 'tests_passed', count: 1 },
        pointsReward: 0,
        isActive: true,
        translations: { uz: { name: 'Birinchi', description: 'Tavsif' } },
      },
      'uz',
    );
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });

  it('submit() is blocked and never calls the API when tests_passed_in_category has no category selected', async () => {
    const createBadge = vi.fn(() => of(BADGE));
    const { fixture } = await setup({ mode: 'create' }, { createBadge });

    const form = fixture.componentInstance.form;
    form.controls.slug.setValue('cat-badge');
    form.controls.kind.setValue('automatic');
    form.controls.ruleType.setValue('tests_passed_in_category');
    form.controls.ruleCount.setValue(1);
    // ruleCategoryId deliberately left unset.
    fixture.componentInstance.translationGroup('uz').controls.name.setValue('Nom');
    fixture.componentInstance.translationGroup('uz').controls.description.setValue('Tavsif');

    expect(form.controls.ruleCategoryId.valid).toBe(false);

    fixture.componentInstance.submit();

    expect(createBadge).not.toHaveBeenCalled();
    expect(fixture.componentInstance.submitting()).toBe(false);
    expect(form.controls.ruleCategoryId.touched).toBe(true);
  });

  it('submit() nulls the rule after kind is switched back to manual, even with a stale automatic rule selection', async () => {
    const createBadge = vi.fn(() => of(BADGE));
    const { fixture } = await setup({ mode: 'create' }, { createBadge });

    const form = fixture.componentInstance.form;
    form.controls.slug.setValue('was-automatic');
    form.controls.kind.setValue('automatic');
    form.controls.ruleType.setValue('total_points');
    form.controls.rulePoints.setValue(50);
    // Switch back to manual — the rule controls above are left exactly as they were,
    // simulating a UI where the (now-hidden) rule fieldset was never touched again.
    form.controls.kind.setValue('manual');
    fixture.componentInstance.translationGroup('uz').controls.name.setValue('Nom');
    fixture.componentInstance.translationGroup('uz').controls.description.setValue('Tavsif');

    fixture.componentInstance.submit();

    await vi.waitFor(() => expect(createBadge).toHaveBeenCalledTimes(1));
    expect(createBadge).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'manual', rule: null }),
      'uz',
    );
  });

  it('edit mode: walks GET /admin/badges per locale and prefills structural fields plus every locale', async () => {
    const getBadges = vi.fn(
      (_query: unknown, locale: string): ReturnType<BadgesApiService['getBadges']> =>
        of({
          data: [
            { ...BADGE, locale: locale as BadgeDefinition['locale'], name: `Birinchi (${locale})` },
          ],
          meta: { hasMore: false },
        } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const { fixture } = await setup({ mode: 'edit', badge: BADGE }, { getBadges });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    expect(getBadges).toHaveBeenCalledTimes(3);
    expect(fixture.componentInstance.form.controls.slug.value).toBe('first-pass');
    expect(fixture.componentInstance.form.controls.ruleType.value).toBe('tests_passed');
    expect(fixture.componentInstance.form.controls.ruleCount.value).toBe(1);
    expect(fixture.componentInstance.translationGroup('uz').controls.name.value).toBe(
      'Birinchi (uz)',
    );
    expect(fixture.componentInstance.translationGroup('ru').controls.name.value).toBe(
      'Birinchi (ru)',
    );
    expect(fixture.componentInstance.translationGroup('en').controls.name.value).toBe(
      'Birinchi (en)',
    );
  });

  it('edit mode: a locale resolved via server-side fallback (translationFallback / mismatched locale) prefills EMPTY, never the borrowed text', async () => {
    const getBadges = vi.fn(
      (_query: unknown, locale: string): ReturnType<BadgesApiService['getBadges']> => {
        if (locale === 'ru') {
          return of({
            data: [{ ...BADGE, locale: 'uz', translationFallback: true, name: 'Birinchi (uz)' }],
            meta: { hasMore: false },
          } satisfies AdminBadgesResponse);
        }
        return of({
          data: [
            { ...BADGE, locale: locale as BadgeDefinition['locale'], name: `Birinchi (${locale})` },
          ],
          meta: { hasMore: false },
        } satisfies AdminBadgesResponse);
      },
    ) as unknown as BadgesApiService['getBadges'];
    const { fixture } = await setup({ mode: 'edit', badge: BADGE }, { getBadges });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    expect(fixture.componentInstance.translationGroup('uz').controls.name.value).toBe(
      'Birinchi (uz)',
    );
    expect(fixture.componentInstance.translationGroup('en').controls.name.value).toBe(
      'Birinchi (en)',
    );
    expect(fixture.componentInstance.translationGroup('ru').controls.name.value).toBe('');
    expect(fixture.componentInstance.translationGroup('ru').controls.description.value).toBe('');
  });

  it('submit() after editing a fallback-prefilled badge omits the fallback locale (ru) from the payload entirely', async () => {
    const getBadges = vi.fn(
      (_query: unknown, locale: string): ReturnType<BadgesApiService['getBadges']> => {
        if (locale === 'ru') {
          return of({
            data: [{ ...BADGE, locale: 'uz', translationFallback: true, name: 'Birinchi (uz)' }],
            meta: { hasMore: false },
          } satisfies AdminBadgesResponse);
        }
        return of({
          data: [{ ...BADGE, locale: locale as BadgeDefinition['locale'] }],
          meta: { hasMore: false },
        } satisfies AdminBadgesResponse);
      },
    ) as unknown as BadgesApiService['getBadges'];
    const patchBadge = vi.fn(() => of(BADGE));
    const { fixture } = await setup({ mode: 'edit', badge: BADGE }, { getBadges, patchBadge });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    // Touch an unrelated field only — never re-type any translation.
    fixture.componentInstance.form.controls.pointsReward.setValue(25);

    fixture.componentInstance.submit();

    // `objectContaining`'s nested `translations` value is still compared exactly (no
    // partial matching inside a plain nested object), so a stray `ru` key fails this too.
    await vi.waitFor(() => expect(patchBadge).toHaveBeenCalledTimes(1));
    expect(patchBadge).toHaveBeenCalledWith(
      BADGE.id,
      expect.objectContaining({
        pointsReward: 25,
        translations: {
          uz: { name: 'Birinchi (uz)', description: 'Tavsif (uz)' },
          en: { name: 'Birinchi (uz)', description: 'Tavsif (uz)' },
        },
      }),
      'uz',
    );
  });

  it('edit mode: shows notFound when the badge id turns up in none of the three locale walks, and hides the footer', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [], meta: { hasMore: false } }),
    ) as unknown as BadgesApiService['getBadges'];
    const { fixture } = await setup(
      { mode: 'edit', badge: { ...BADGE, id: 'missing-id' } },
      { getBadges },
    );

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.componentInstance.notFound()).toBe(true);
    expect(query(fixture, '[data-kh-badge-save]')).toBeNull();
  });

  it('submit() in edit mode patches the badge by id and closes with true', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const patchBadge = vi.fn(() => of(BADGE));
    const { fixture, close } = await setup(
      { mode: 'edit', badge: BADGE },
      { getBadges, patchBadge },
    );
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.submit();

    await vi.waitFor(() => expect(patchBadge).toHaveBeenCalledTimes(1));
    expect(patchBadge).toHaveBeenCalledWith(
      BADGE.id,
      expect.objectContaining({ slug: 'first-pass' }),
      'uz',
    );
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });

  it('clicking the footer Save button (outside the <form>, via form="badge-form") also submits', async () => {
    const createBadge = vi.fn(() => of(BADGE));
    const { fixture } = await setup({ mode: 'create' }, { createBadge });

    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    fixture.componentInstance.translationGroup('uz').controls.name.setValue('Kimyo');
    fixture.componentInstance.translationGroup('uz').controls.description.setValue('Fan');
    query<HTMLButtonElement>(fixture, '[data-kh-badge-save]')?.click();

    await vi.waitFor(() => expect(createBadge).toHaveBeenCalledTimes(1));
  });

  it('Cancel closes the dialog and never calls the API', async () => {
    const createBadge = vi.fn(() => of(BADGE));
    const patchBadge = vi.fn(() => of(BADGE));
    const { fixture, close } = await setup(
      { mode: 'edit', badge: BADGE },
      {
        createBadge,
        patchBadge,
        getBadges: vi.fn(() =>
          of({ data: [BADGE], meta: { hasMore: false } }),
        ) as unknown as BadgesApiService['getBadges'],
      },
    );
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    query<HTMLButtonElement>(fixture, '[data-kh-badge-cancel]')?.click();

    expect(close).toHaveBeenCalledWith();
    expect(createBadge).not.toHaveBeenCalled();
    expect(patchBadge).not.toHaveBeenCalled();
  });

  it('disables the shell close (X) button while a save is pending, and closes normally once it resolves', async () => {
    // Left unresolved until the test drives it — proves the disabled state holds for the
    // entire in-flight window, not just synchronously right after clicking Save.
    const pending = new Subject<BadgeDefinition>();
    const createBadge = vi.fn(() => pending.asObservable());
    const { fixture, close } = await setup({ mode: 'create' }, { createBadge });

    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    fixture.componentInstance.translationGroup('uz').controls.name.setValue('Kimyo');
    fixture.componentInstance.translationGroup('uz').controls.description.setValue('Fan');
    query<HTMLButtonElement>(fixture, '[data-kh-badge-save]')?.click();
    fixture.detectChanges();

    await vi.waitFor(() => expect(createBadge).toHaveBeenCalledTimes(1));
    const closeButton = query<HTMLButtonElement>(fixture, '[data-kh-dialog-close]');
    expect(closeButton?.disabled).toBe(true);
    closeButton?.click();
    expect(close).not.toHaveBeenCalled();

    pending.next(BADGE);
    pending.complete();
    fixture.detectChanges();

    await vi.waitFor(() => expect(closeButton?.disabled).toBe(false));
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });

  it('delete requires arm then confirm — a single click does not call the API, and arming moves focus to Confirm', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const deleteBadge = vi.fn(() => of(undefined));
    const { fixture, close } = await setup(
      { mode: 'edit', badge: BADGE },
      { getBadges, deleteBadge },
    );
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    query<HTMLButtonElement>(fixture, '[data-kh-badge-delete-arm]')?.click();
    expect(deleteBadge).not.toHaveBeenCalled();
    fixture.detectChanges();

    await vi.waitFor(() => {
      const confirmButton = query<HTMLButtonElement>(fixture, '[data-kh-badge-delete-confirm]');
      expect(confirmButton).not.toBeNull();
      expect(document.activeElement).toBe(confirmButton);
    });
    const warning = query(fixture, '[role="alert"]');
    expect(warning?.textContent?.trim()).toBe(
      'Bu nishon oʻchirilsinmi? Buni ortga qaytarib boʻlmaydi.',
    );

    query<HTMLButtonElement>(fixture, '[data-kh-badge-delete-confirm]')?.click();

    await vi.waitFor(() => expect(deleteBadge).toHaveBeenCalledWith(BADGE.id));
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(true));
  });

  it('surfaces a translated BADGE_IN_USE error when delete fails, and does not close', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const deleteBadge = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { error: { code: 'BADGE_IN_USE' } } }),
      ),
    );
    const { fixture, close } = await setup(
      { mode: 'edit', badge: BADGE },
      { getBadges, deleteBadge },
    );
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.confirmDelete();

    await vi.waitFor(() =>
      expect(fixture.componentInstance.formErrorKey()).toBe('errors.BADGE_IN_USE'),
    );
    expect(close).not.toHaveBeenCalled();
  });

  it('offers rule-category select options from GET /admin/categories via TaxonomyApiService, depth-indented', async () => {
    const category: AdminCategoryRow = {
      id: 'cat-1',
      parentId: null,
      slug: 'science',
      depth: 1,
      sortOrder: 0,
      icon: null,
      isActive: true,
      translations: { uz: { name: 'Fan', description: null } },
    };
    const getAdminCategories = vi.fn((): ReturnType<TaxonomyApiService['getAdminCategories']> =>
      of([category]),
    ) as unknown as TaxonomyApiService['getAdminCategories'];
    const { fixture } = await setup({ mode: 'create' }, {}, { getAdminCategories });

    await vi.waitFor(() => expect(fixture.componentInstance.categoryOptions().length).toBe(1));
    expect(fixture.componentInstance.categoryOptions()).toEqual([{ id: 'cat-1', label: '— Fan' }]);
  });

  it('maps the footer buttons to the shared variant the owner ruled for each action type', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const { fixture } = await setup({ mode: 'edit', badge: BADGE }, { getBadges });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const save = query<HTMLButtonElement>(fixture, '[data-kh-badge-save]');
    const deleteArm = query<HTMLButtonElement>(fixture, '[data-kh-badge-delete-arm]');

    // Save is BTN_PRIMARY (solid accent fill).
    expect(save?.className).toContain('bg-[var(--kh-color-accent)]');
    // Delete is the arming click of a two-step confirm — BTN_DANGER_STROKED, not solid.
    expect(deleteArm?.className).toContain('border-[var(--kh-status-rejected-border)]');
    expect(deleteArm?.className).not.toContain('bg-[var(--kh-status-rejected-text)]');
  });

  it('create mode shows no Delete button (there is no row to delete yet)', async () => {
    const { fixture } = await setup({ mode: 'create' });

    expect(query(fixture, '[data-kh-badge-delete-arm]')).toBeNull();
    expect(query(fixture, '[data-kh-badge-delete-confirm]')).toBeNull();
  });

  it('edit mode: a failed locale walk shows the load error banner, hides the footer, and leaves the shell close (X) button enabled', async () => {
    const getBadges = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 500, error: { error: { code: 'INTERNAL' } } }),
      ),
    ) as unknown as BadgesApiService['getBadges'];
    const { fixture } = await setup({ mode: 'edit', badge: BADGE }, { getBadges });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.componentInstance.loadErrorKey()).toBe('errors.INTERNAL');
    const alert = query(fixture, '[role="alert"]');
    expect(alert?.textContent?.trim().length).toBeGreaterThan(0);
    // The form/footer never render — nothing to save, nothing to delete, while the load
    // itself is broken.
    expect(query(fixture, '#badge-form')).toBeNull();
    expect(query(fixture, '[data-kh-badge-save]')).toBeNull();
    expect(query(fixture, '[data-kh-badge-cancel]')).toBeNull();
    // The shell's own close (X) is never gated on `loadErrorKey()` — only `submitting()`,
    // which is `false` here — so there is still a way out of the dialog.
    const closeButton = query<HTMLButtonElement>(fixture, '[data-kh-dialog-close]');
    expect(closeButton?.disabled).toBe(false);
  });

  it('scrolls the error banner into view after a failing save, so a 409 near the bottom of the long form is not missed', async () => {
    const scrollIntoView = vi.fn();
    // jsdom does not implement `scrollIntoView` at all — assigning it doubles as the
    // polyfill and the spy.
    Element.prototype.scrollIntoView = scrollIntoView;
    const createBadge = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { error: { code: 'BADGE_IN_USE' } } }),
      ),
    );
    const { fixture } = await setup({ mode: 'create' }, { createBadge });

    fixture.componentInstance.form.controls.slug.setValue('chemistry');
    fixture.componentInstance.translationGroup('uz').controls.name.setValue('Kimyo');
    fixture.componentInstance.translationGroup('uz').controls.description.setValue('Fan');
    fixture.componentInstance.submit();

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.formErrorKey()).toBe('errors.BADGE_IN_USE');
    });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    });
  });
});
