import { Dialog } from '@angular/cdk/dialog';
import { ApplicationInitStatus, Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { DialogShellComponent } from './dialog-shell.component';

@Component({
  imports: [DialogShellComponent],
  template: `
    <kh-dialog-shell title="Create badge">
      <p data-testid="body">body content</p>
      <button khFooter type="button" data-testid="save">Save</button>
    </kh-dialog-shell>
  `,
})
class TestHostComponent {}

async function setup() {
  await TestBed.configureTestingModule({
    providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n()],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  return TestBed.inject(Dialog);
}

describe('DialogShellComponent', () => {
  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
  });

  it('renders the title, projects body and khFooter content, and closes on the close button', async () => {
    const dialog = await setup();
    const ref = dialog.open<void, unknown, TestHostComponent>(TestHostComponent, {
      panelClass: 'kh-dialog-panel',
      backdropClass: 'kh-dialog-backdrop',
    });

    const root = document.body;
    await vi.waitFor(() =>
      expect(root.querySelector('h2')?.textContent?.trim()).toBe('Create badge'),
    );
    expect(root.querySelector('[data-testid="body"]')?.textContent).toBe('body content');
    expect(root.querySelector('[data-testid="save"]')?.textContent).toBe('Save');

    let closed = false;
    ref.closed.subscribe(() => {
      closed = true;
    });

    const closeButton = root.querySelector<HTMLButtonElement>('[data-kh-dialog-close]');
    expect(closeButton?.getAttribute('aria-label')).toBeTruthy();
    closeButton?.click();

    expect(closed).toBe(true);
  });
});
