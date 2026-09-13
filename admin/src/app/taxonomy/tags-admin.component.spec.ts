import type { DialogRef } from '@angular/cdk/dialog';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import type { AdminTagRow } from '@knowhub/contracts';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { KhDialogService } from '../shared/dialog/kh-dialog.service';
import { TagFormDialogComponent } from './tag-form-dialog.component';
import { TagsAdminComponent } from './tags-admin.component';
import { TaxonomyApiService } from './taxonomy-api.service';

/** `ru` is deliberately absent — see `CategoriesAdminComponent`'s spec for the full
 * "fallback resurrection" writeup this shape guards against (Phase 7 T11c fix pass). */
const TAG: AdminTagRow = {
  id: '0192b2e0-0000-7000-8000-0000000000e1',
  slug: 'physics',
  usageCount: 4,
  translations: {
    uz: { name: 'Fizika' },
    en: { name: 'Physics' },
  },
};

function fakeDialogRef(result: unknown): DialogRef<unknown, unknown> {
  return { closed: of(result) } as unknown as DialogRef<unknown, unknown>;
}

async function setup(
  api: Partial<TaxonomyApiService>,
  dialog: { open: (...args: unknown[]) => DialogRef<unknown, unknown> },
) {
  await TestBed.configureTestingModule({
    imports: [TagsAdminComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideRouter([]),
      provideNoopAnimations(),
      ...provideKnowhubI18n(),
      { provide: TaxonomyApiService, useValue: api },
      { provide: KhDialogService, useValue: dialog as unknown as KhDialogService },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(TagsAdminComponent);
  fixture.detectChanges();
  return fixture;
}

describe('TagsAdminComponent', () => {
  it('renders GET /admin/tags rows for the admin UI active locale, in a horizontally scrollable table', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup({ getAdminTags }, { open });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent as string).toContain('Fizika');
    const wrapper = (fixture.nativeElement as HTMLElement).querySelector('.overflow-x-auto');
    expect(wrapper?.textContent).toContain('Fizika');
  });

  it('shows the empty state when there are no tags', async () => {
    const getAdminTags = vi.fn(() => of([]));
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup({ getAdminTags }, { open });

    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Hozircha teglar yoʻq.');
    expect(text).toContain('Siz qoʻshgan teglar shu yerda koʻrinadi.');
  });

  it('Add opens TagFormDialogComponent in create mode, disableClose, autofocus on the slug field', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup({ getAdminTags }, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openCreate();

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(TagFormDialogComponent, {
      data: { mode: 'create' },
      disableClose: true,
      autoFocus: '#tag-slug',
    });
  });

  it('Edit opens TagFormDialogComponent in edit mode with the row as data', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup({ getAdminTags }, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));

    fixture.componentInstance.openEditById(TAG.id);

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(TagFormDialogComponent, {
      data: { mode: 'edit', row: TAG },
      disableClose: true,
      autoFocus: '#tag-slug',
    });
  });

  it('reloads the list when the dialog closes with a truthy result', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const open = vi.fn(() => fakeDialogRef(true));
    const fixture = await setup({ getAdminTags }, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    expect(getAdminTags).toHaveBeenCalledTimes(1);

    fixture.componentInstance.openCreate();

    await vi.waitFor(() => expect(getAdminTags).toHaveBeenCalledTimes(2));
  });

  it('does not reload the list when the dialog closes without a result (Cancel or the close button — disableClose: true means Escape does not close it)', async () => {
    const getAdminTags = vi.fn(() => of([TAG]));
    const open = vi.fn(() => fakeDialogRef(undefined));
    const fixture = await setup({ getAdminTags }, { open });
    await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false));
    expect(getAdminTags).toHaveBeenCalledTimes(1);

    fixture.componentInstance.openCreate();

    expect(getAdminTags).toHaveBeenCalledTimes(1);
  });
});
