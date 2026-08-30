import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { ContentDiffViewComponent } from './content-diff-view.component';
import type { ContentDiffResult } from './content-diff.util';

const DIFF: ContentDiffResult = {
  scalarFields: [
    { field: 'accessLevel', liveValue: 'public', pendingValue: 'registered', changed: true },
    { field: 'categoryId', liveValue: 'category-1', pendingValue: 'category-1', changed: false },
  ],
  translations: [
    {
      locale: 'uz',
      status: 'changed',
      live: {
        locale: 'uz',
        title: 'Old title',
        slug: 'old',
        summary: null,
        bodyJson: { type: 'doc', content: [] },
        bodyHtml: '<p>old</p>',
      },
      pending: {
        locale: 'uz',
        title: 'New title',
        slug: 'old',
        summary: null,
        bodyJson: { type: 'doc', content: [] },
        bodyHtml: '<p>new</p>',
      },
      titleChanged: true,
      slugChanged: false,
      summaryChanged: false,
      bodyHtmlChanged: true,
    },
  ],
};

async function setup() {
  await TestBed.configureTestingModule({
    imports: [ContentDiffViewComponent],
    providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n()],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ContentDiffViewComponent);
  fixture.componentRef.setInput('diff', DIFF);
  fixture.detectChanges();
  return fixture;
}

describe('ContentDiffViewComponent', () => {
  it('flags the changed scalar field row and leaves the unchanged one unflagged', async () => {
    const fixture = await setup();

    const rows = fixture.nativeElement.querySelectorAll(
      'tr[data-field]',
    ) as NodeListOf<HTMLElement>;
    const accessLevelRow = [...rows].find((row) => row.dataset['field'] === 'accessLevel');
    const categoryIdRow = [...rows].find((row) => row.dataset['field'] === 'categoryId');

    expect(accessLevelRow?.dataset['changed']).toBe('true');
    expect(categoryIdRow?.dataset['changed']).toBe('false');
  });

  it('marks the translation card with its diff status', async () => {
    const fixture = await setup();

    const card = fixture.nativeElement.querySelector('[data-locale="uz"]') as HTMLElement;
    expect(card.dataset['status']).toBe('changed');
  });
});
