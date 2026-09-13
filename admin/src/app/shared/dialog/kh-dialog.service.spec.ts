import { DIALOG_DATA, Dialog } from '@angular/cdk/dialog';
import { Component, inject, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { KhDialogService } from './kh-dialog.service';

@Component({
  selector: 'app-test-dialog-content',
  template: `<p data-testid="dialog-content">hello dialog</p>`,
})
class TestDialogContentComponent {}

let capturedData: unknown;

@Component({
  selector: 'app-test-dialog-data-consumer',
  template: ``,
})
class TestDialogDataConsumerComponent {
  constructor() {
    capturedData = inject(DIALOG_DATA);
  }
}

function setup(): KhDialogService {
  TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  return TestBed.inject(KhDialogService);
}

describe('KhDialogService', () => {
  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
  });

  it('opens the given component into the overlay with the kh panel and backdrop classes', () => {
    const service = setup();

    const ref = service.open(TestDialogContentComponent);

    expect(document.body.querySelector('[data-testid="dialog-content"]')?.textContent).toBe(
      'hello dialog',
    );
    expect(document.body.querySelector('.kh-dialog-panel')).not.toBeNull();
    expect(document.body.querySelector('.kh-dialog-backdrop')).not.toBeNull();

    ref.close();
  });

  it('emits the close() result on closed', () => {
    const service = setup();
    const ref = service.open<TestDialogContentComponent, unknown, string>(
      TestDialogContentComponent,
    );

    let result: string | undefined;
    ref.closed.subscribe((value) => {
      result = value;
    });

    ref.close('saved');

    expect(result).toBe('saved');
  });

  it('closes on Escape', () => {
    const service = setup();
    const ref = service.open(TestDialogContentComponent);

    let closed = false;
    ref.closed.subscribe(() => {
      closed = true;
    });

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
    );

    expect(closed).toBe(true);
  });

  it('passes options.data through to the opened component via DIALOG_DATA', () => {
    const service = setup();
    capturedData = undefined;

    const ref = service.open(TestDialogDataConsumerComponent, { data: 'hello-data' });

    expect(capturedData).toBe('hello-data');
    ref.close();
  });

  it('passes disableClose through to the underlying CDK dialog', () => {
    const service = setup();

    const ref = service.open(TestDialogContentComponent, { disableClose: true });

    expect(ref.disableClose).toBe(true);
    ref.close();
  });

  it('passes autoFocus through to the underlying CDK dialog', () => {
    const service = setup();

    const ref = service.open(TestDialogContentComponent, { autoFocus: 'dialog' });

    expect(ref.config.autoFocus).toBe('dialog');
    ref.close();
  });
});
