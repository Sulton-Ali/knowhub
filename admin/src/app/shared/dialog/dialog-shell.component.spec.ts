import { Dialog } from '@angular/cdk/dialog';
import { ApplicationInitStatus, Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { DialogShellComponent, KhDialogFooterDirective } from './dialog-shell.component';
import { KhDialogService } from './kh-dialog.service';

@Component({
  imports: [DialogShellComponent, KhDialogFooterDirective],
  template: `
    <kh-dialog-shell heading="Create badge">
      <p data-testid="body">body content</p>
      <button khFooter type="button" data-testid="save">Save</button>
    </kh-dialog-shell>
  `,
})
class TestHostWithFooterComponent {}

@Component({
  imports: [DialogShellComponent],
  template: `
    <kh-dialog-shell heading="No footer">
      <p data-testid="body">body content</p>
    </kh-dialog-shell>
  `,
})
class TestHostWithoutFooterComponent {}

@Component({
  imports: [DialogShellComponent],
  template: `
    <kh-dialog-shell heading="Close disabled" [closeDisabled]="true">
      <p data-testid="body">body content</p>
    </kh-dialog-shell>
  `,
})
class TestHostCloseDisabledComponent {}

async function setup(): Promise<KhDialogService> {
  await TestBed.configureTestingModule({
    providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n()],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  return TestBed.inject(KhDialogService);
}

describe('DialogShellComponent', () => {
  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
  });

  it('renders the title, wires an accessible modal container, projects khFooter inside the footer row, and closes on the close button', async () => {
    const service = await setup();
    const ref = service.open<TestHostWithFooterComponent>(TestHostWithFooterComponent);

    const root = document.body;
    await vi.waitFor(() =>
      expect(root.querySelector('h2')?.textContent?.trim()).toBe('Create badge'),
    );

    // MAJOR 1 — modal + accessible name.
    const container = root.querySelector('cdk-dialog-container');
    const heading = root.querySelector('h2');
    expect(heading?.id).toBeTruthy();
    expect(container?.getAttribute('aria-modal')).toBe('true');
    expect(container?.getAttribute('aria-labelledby')).toBe(heading?.id);

    expect(root.querySelector('[data-testid="body"]')?.textContent).toBe('body content');

    // MINOR 3 — the projected footer button is inside the footer row, not just in body().
    const footer = root.querySelector('[data-kh-dialog-footer]');
    expect(footer).not.toBeNull();
    expect(footer?.querySelector('[data-testid="save"]')).not.toBeNull();

    let closed = false;
    ref.closed.subscribe(() => {
      closed = true;
    });

    // MINOR 4 — the real i18n value (defaultLang 'uz'), not just a truthy string.
    const closeButton = root.querySelector<HTMLButtonElement>('[data-kh-dialog-close]');
    expect(closeButton?.getAttribute('aria-label')).toBe('Yopish');
    closeButton?.click();

    expect(closed).toBe(true);
  });

  it('omits the footer row when no khFooter content is projected', async () => {
    const service = await setup();
    service.open<TestHostWithoutFooterComponent>(TestHostWithoutFooterComponent);

    const root = document.body;
    await vi.waitFor(() => expect(root.querySelector('h2')?.textContent?.trim()).toBe('No footer'));

    expect(root.querySelector('[data-kh-dialog-footer]')).toBeNull();
  });

  it('disables the close button when closeDisabled is true, and clicking it does not close', async () => {
    const service = await setup();
    const ref = service.open<TestHostCloseDisabledComponent>(TestHostCloseDisabledComponent);

    const root = document.body;
    await vi.waitFor(() =>
      expect(root.querySelector('h2')?.textContent?.trim()).toBe('Close disabled'),
    );

    let closed = false;
    ref.closed.subscribe(() => {
      closed = true;
    });

    const closeButton = root.querySelector<HTMLButtonElement>('[data-kh-dialog-close]');
    expect(closeButton?.disabled).toBe(true);
    closeButton?.click();

    expect(closed).toBe(false);
  });
});
