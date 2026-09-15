import { Dialog } from '@angular/cdk/dialog';
import { ApplicationInitStatus, Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { DialogShellComponent, KhDialogFooterDirective } from './dialog-shell.component';
import { KhDialogService } from './kh-dialog.service';

/**
 * Reads `kh-dialog.css`'s own source text for the `kh-dialog.css source guard` describe
 * block below (see its comment for why). Two more direct routes were tried first and
 * both hit a wall this file's scope can't cross:
 *  - A static `import khDialogCss from './kh-dialog.css?raw'` compiles, but Angular's own
 *    Vite CSS plugin intercepts every `.css`-extension import before Vite's built-in
 *    `?raw` handling runs, regardless of the query string — it returns an empty CSS
 *    Modules-style object (`{}`), not the raw text, so there is nothing to assert against.
 *  - A static `import { readFileSync } from 'node:fs'` needs `@types/node`, which is a
 *    `backend`-only devDependency today — adding it to `admin` for one test is a new
 *    dependency on a package that doesn't have it.
 * A dynamic `import()` of a `string`-typed (not string-LITERAL-typed) module specifier
 * sidesteps both: TypeScript can't statically resolve a non-literal specifier, so it
 * types the result `Promise<any>` without needing `@types/node`'s ambient module
 * declaration for `node:fs` at all — and a dynamic import bypasses Angular's
 * static-analysis CSS plugin, so Vite/Vitest (which runs tests under real Node) resolves
 * the Node built-in directly, not as a CSS asset. The path itself comes from
 * `import.meta.dirname`, not `node:url`'s `fileURLToPath` — see the comment on that line.
 */
async function readKhDialogCssSource(): Promise<string> {
  const fsModuleSpecifier: string = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsModuleSpecifier)) as {
    readFileSync: (path: string, encoding: string) => string;
  };
  // `import.meta.dirname` (real filesystem path, Vite-populated) rather than
  // `new URL('./kh-dialog.css', import.meta.url)` — Vite specially recognizes that exact
  // `new URL(literal, import.meta.url)` syntactic pattern as a static-asset reference and
  // rewrites it to the dev-server's served URL (`http://localhost:.../kh-dialog.css`),
  // not a real filesystem path, which `node:fs` can't read from.
  const dirname = (import.meta as unknown as { dirname: string }).dirname;
  return fs.readFileSync(`${dirname}/kh-dialog.css`, 'utf8');
}

/**
 * F8 (2026-09-15): the height cap in `kh-dialog.css`'s class comment is real in the real
 * app, but jsdom applies no CSS cascade at all — it can't tell `.kh-dialog-panel {
 * max-height: 88dvh }` apart from CDK's runtime-injected `.cdk-overlay-pane { max-height:
 * 100% }`, so a class-presence assertion on rendered DOM would pass whether or not the
 * specificity fix actually outranks CDK. That fix (the compound
 * `.cdk-overlay-pane.kh-dialog-panel` selector, see `kh-dialog.css`'s class comment) was
 * verified live with Playwright against the running admin app, not here. The
 * `kh-dialog.css source guard` suite below is the regression guard for it instead: it
 * reads the stylesheet's own source text and pins the compound selector and the
 * shrink-chain rule directly, since a cascade-dependent outcome can't be pinned any other
 * way inside jsdom.
 */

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

@Component({
  imports: [DialogShellComponent],
  template: `
    <kh-dialog-shell heading="Tall form">
      <div data-testid="tall-body" style="height: 3000px">tall body content</div>
    </kh-dialog-shell>
  `,
})
class TestHostTallBodyComponent {}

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

  it('caps the panel height and scrolls only the body when its content is taller than the panel (F5)', async () => {
    const service = await setup();
    service.open<TestHostTallBodyComponent>(TestHostTallBodyComponent);

    const root = document.body;
    await vi.waitFor(() => expect(root.querySelector('h2')?.textContent?.trim()).toBe('Tall form'));

    // The shell is the first link in the flex-shrink chain that starts at
    // `.kh-dialog-panel`'s capped height (kh-dialog.css, global): a flex column that can
    // itself shrink (`min-h-0`), so header/footer stay put and only the body can scroll.
    // `h-full` is inert above the 640px breakpoint but required below it, where the panel
    // has an explicit height instead of just a cap (see the class comment).
    const shell = root.querySelector('kh-dialog-shell');
    expect(shell?.classList.contains('flex')).toBe(true);
    expect(shell?.classList.contains('h-full')).toBe(true);
    expect(shell?.classList.contains('flex-col')).toBe(true);
    expect(shell?.classList.contains('min-h-0')).toBe(true);

    // The body is the chain's last link and the one scrollable region (jsdom does no
    // layout, so this is a class/attribute assertion, not a measured
    // scrollHeight/clientHeight comparison).
    const body = root.querySelector('[data-kh-dialog-body]');
    expect(body).not.toBeNull();
    expect(body?.classList.contains('flex-1')).toBe(true);
    expect(body?.classList.contains('min-h-0')).toBe(true);
    expect(body?.classList.contains('overflow-y-auto')).toBe(true);
    expect(body?.querySelector('[data-testid="tall-body"]')?.textContent).toBe('tall body content');
  });
});

describe('kh-dialog.css source guard (F8)', () => {
  let khDialogCss: string;

  beforeAll(async () => {
    khDialogCss = await readKhDialogCssSource();
  });

  it('never styles the panel with the bare `.kh-dialog-panel` selector', () => {
    // A rule that targets the panel with the bare `.kh-dialog-panel` selector (alone, or
    // in a selector list) is 0-1-0 and loses a same-specificity tie against CDK's
    // runtime-injected `.cdk-overlay-pane` rule (see the class comment above these
    // rules) — every panel rule must use the compound `.cdk-overlay-pane.kh-dialog-panel`
    // (0-2-0) selector instead. Descendant selectors like `.kh-dialog-panel >
    // .cdk-dialog-container` are fine and NOT what this guards against — only a rule that
    // opens on the panel itself, bare, is the regression.
    expect(khDialogCss).not.toMatch(/^\s*\.kh-dialog-panel\s*\{/m);
    expect(khDialogCss).not.toMatch(/\.kh-dialog-panel\s*,/);
  });

  it('keeps the compound .cdk-overlay-pane.kh-dialog-panel selector on the base and mobile panel rules', () => {
    const panelRuleCount = (khDialogCss.match(/\.cdk-overlay-pane\.kh-dialog-panel\s*\{/g) ?? [])
      .length;
    expect(panelRuleCount).toBeGreaterThanOrEqual(2);
  });

  it('keeps the shrink-chain rule that turns the opened component into a min-height: 0 flex column', () => {
    expect(khDialogCss).toMatch(
      /\.kh-dialog-panel\s*>\s*\.cdk-dialog-container\s*>\s*\*\s*\{[^}]*min-height:\s*0/,
    );
  });
});
