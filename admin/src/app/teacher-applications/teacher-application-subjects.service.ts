import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { type AdminCategoryRow, type LocaleCode } from '@knowhub/contracts';
import { map, Observable, shareReplay } from 'rxjs';

import { TaxonomyApiService } from '../taxonomy/taxonomy-api.service';

/** Same fallback order the backend applies when resolving a category's name for a
 * requested locale (`backend/src/taxonomy/taxonomy-locale.ts` `resolveCategoryTranslation`
 * — requested locale, then uz → ru → en). */
const LOCALE_FALLBACK_ORDER: readonly LocaleCode[] = ['uz', 'ru', 'en'];

/** One `subjectIds` entry resolved for display. `name` is `null` when the id has no
 * matching row in `GET /admin/categories` — deleted, or simply wrong — so a caller can
 * render a distinct "unknown" label instead of crashing or showing a bare UUID. */
export interface SubjectDisplayItem {
  readonly id: string;
  readonly name: string | null;
}

/**
 * Resolves `teacher_applications.subject_ids` (owner ruling 2026-08-30: these are
 * CATEGORY ids, `packages/contracts/src/teacher-applications.ts`) to display names for the
 * moderator decision screen, via `GET /admin/categories`
 * (`TaxonomyApiService.getAdminCategories`, Phase 7 T12/T11c — every locale's translation
 * map, includes inactive categories, one flat fetch).
 *
 * The category list is fetched ONCE and shared (`shareReplay(1)`) across every caller —
 * a plain service-level cache rather than a full store like `TeacherApplicationsStore`:
 * there is nothing here that mutates locally (no decide/edit flow touches a category), so
 * a single cached HTTP observable is enough.
 */
@Injectable({ providedIn: 'root' })
export class TeacherApplicationSubjectsService {
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);

  private categories$: Observable<AdminCategoryRow[]> | undefined;

  /** Resolves `subjectIds` to display items in the CURRENT active UI locale (read fresh
   * per call, same posture `CategoriesAdminComponent.load` takes on `activeLocale` —
   * never cached across a locale switch). */
  resolveSubjects(subjectIds: readonly string[]): Observable<SubjectDisplayItem[]> {
    const locale = this.transloco.getActiveLang() as LocaleCode;
    return this.categoriesShared().pipe(
      map((rows) => {
        const byId = new Map(rows.map((row) => [row.id, row]));
        return subjectIds.map((id): SubjectDisplayItem => {
          const row = byId.get(id);
          return { id, name: row ? resolveDisplayName(row, locale) : null };
        });
      }),
    );
  }

  private categoriesShared(): Observable<AdminCategoryRow[]> {
    this.categories$ ??= this.api.getAdminCategories().pipe(shareReplay(1));
    return this.categories$;
  }
}

function resolveDisplayName(row: AdminCategoryRow, locale: LocaleCode): string {
  const direct = row.translations[locale];
  if (direct) {
    return direct.name;
  }
  for (const fallbackLocale of LOCALE_FALLBACK_ORDER) {
    const translation = row.translations[fallbackLocale];
    if (translation) {
      return translation.name;
    }
  }
  return row.slug;
}
