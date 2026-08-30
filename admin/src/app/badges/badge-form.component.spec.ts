import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import type { AdminBadgesResponse, AdminCategoryRow, BadgeDefinition } from '@knowhub/contracts';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { TaxonomyApiService } from '../taxonomy/taxonomy-api.service';
import { BadgesApiService } from './badges-api.service';
import { BadgeFormComponent } from './badge-form.component';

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

async function setup(options: {
  id?: string;
  getBadges?: BadgesApiService['getBadges'];
  createBadge?: BadgesApiService['createBadge'];
  patchBadge?: BadgesApiService['patchBadge'];
  deleteBadge?: BadgesApiService['deleteBadge'];
  getAdminCategories?: TaxonomyApiService['getAdminCategories'];
}) {
  await TestBed.configureTestingModule({
    imports: [BadgeFormComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { paramMap: convertToParamMap(options.id ? { id: options.id } : {}) },
        },
      },
      {
        provide: BadgesApiService,
        useValue: {
          getBadges: options.getBadges ?? vi.fn(() => of({ data: [], meta: { hasMore: false } })),
          createBadge: options.createBadge ?? vi.fn(),
          patchBadge: options.patchBadge ?? vi.fn(),
          deleteBadge: options.deleteBadge ?? vi.fn(),
        },
      },
      {
        provide: TaxonomyApiService,
        useValue: {
          getAdminCategories:
            options.getAdminCategories ??
            vi.fn((): ReturnType<TaxonomyApiService['getAdminCategories']> => of([])),
        },
      },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(BadgeFormComponent);
  const router = TestBed.inject(Router);
  fixture.detectChanges();
  return { fixture, router };
}

describe('BadgeFormComponent', () => {
  it('create mode: starts with a blank form and no badgeId', async () => {
    const { fixture } = await setup({});

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    expect(fixture.componentInstance.badgeId).toBeNull();
    expect(fixture.componentInstance.form.controls.slug.value).toBe('');
    expect(fixture.componentInstance.form.controls.kind.value).toBe('manual');
  });

  it('submit() creates a badge with only complete (name+description) locales, and navigates to the new id', async () => {
    const createBadge = vi.fn(() => of(BADGE));
    const { fixture, router } = await setup({ createBadge });
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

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
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(['/badges', BADGE.id]));
  });

  it('submit() is blocked and never calls the API when tests_passed_in_category has no category selected', async () => {
    const createBadge = vi.fn(() => of(BADGE));
    const { fixture } = await setup({ createBadge });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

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
    const { fixture, router } = await setup({ createBadge });
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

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
    const { fixture } = await setup({ id: BADGE.id, getBadges });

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
    // uz and en genuinely have their own translation; the `ru` request comes back
    // resolved through the server's OWN locale-fallback onto `uz` content —
    // `translationFallback: true` and `locale: 'uz'` even though `ru` was requested.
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
    const { fixture } = await setup({ id: BADGE.id, getBadges });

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
    const { fixture } = await setup({ id: BADGE.id, getBadges, patchBadge });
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

  it('edit mode: shows notFound when the badge id turns up in none of the three locale walks', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [], meta: { hasMore: false } }),
    ) as unknown as BadgesApiService['getBadges'];
    const { fixture } = await setup({ id: 'missing-id', getBadges });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.componentInstance.notFound()).toBe(true);
  });

  it('submit() in edit mode patches the badge by id', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const patchBadge = vi.fn(() => of(BADGE));
    const { fixture } = await setup({ id: BADGE.id, getBadges, patchBadge });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.submit();

    await vi.waitFor(() => expect(patchBadge).toHaveBeenCalledTimes(1));
    expect(patchBadge).toHaveBeenCalledWith(
      BADGE.id,
      expect.objectContaining({ slug: 'first-pass' }),
      'uz',
    );
  });

  it('delete requires arm then confirm, then navigates back to the list', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const deleteBadge = vi.fn(() => of(undefined));
    const { fixture, router } = await setup({ id: BADGE.id, getBadges, deleteBadge });
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    expect(fixture.componentInstance.deleteArmed()).toBe(false);
    fixture.componentInstance.deleteArmed.set(true);
    fixture.componentInstance.confirmDelete(BADGE.id);

    await vi.waitFor(() => expect(deleteBadge).toHaveBeenCalledWith(BADGE.id));
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(['/badges']));
  });

  it('surfaces a translated BADGE_IN_USE error when delete fails', async () => {
    const getBadges = vi.fn((): ReturnType<BadgesApiService['getBadges']> =>
      of({ data: [BADGE], meta: { hasMore: false } } satisfies AdminBadgesResponse),
    ) as unknown as BadgesApiService['getBadges'];
    const deleteBadge = vi.fn(() =>
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { error: { code: 'BADGE_IN_USE' } } }),
      ),
    );
    const { fixture } = await setup({ id: BADGE.id, getBadges, deleteBadge });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.confirmDelete(BADGE.id);

    await vi.waitFor(() =>
      expect(fixture.componentInstance.deleteErrorKey()).toBe('errors.BADGE_IN_USE'),
    );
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
    const { fixture } = await setup({ getAdminCategories });

    await vi.waitFor(() => expect(fixture.componentInstance.categoryOptions().length).toBe(1));
    expect(fixture.componentInstance.categoryOptions()).toEqual([{ id: 'cat-1', label: '— Fan' }]);
  });
});
