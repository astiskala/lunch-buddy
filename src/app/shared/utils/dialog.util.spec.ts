import { vi } from 'vitest';
import {
  BodyScrollLockController,
  closeDialogElement,
  openDialogElement,
} from './dialog.util';

describe('BodyScrollLockController', () => {
  let body: HTMLElement;

  beforeEach(() => {
    body = document.createElement('div');
    body.style.overflow = 'auto';
    body.style.touchAction = 'pan-y';
  });

  it('locks scrolling and restores the original styles', () => {
    const lock = new BodyScrollLockController(body);

    lock.lock();
    lock.lock();

    expect(body.style.overflow).toBe('hidden');
    expect(body.style.touchAction).toBe('none');
    expect(body.dataset['dialogScrollLockCount']).toBe('1');

    lock.unlock();
    lock.unlock();

    expect(body.style.overflow).toBe('auto');
    expect(body.style.touchAction).toBe('pan-y');
    expect(Object.hasOwn(body.dataset, 'dialogScrollLockCount')).toBe(false);
    expect(Object.hasOwn(body.dataset, 'dialogOriginalOverflow')).toBe(false);
  });

  it('keeps scrolling locked until every dialog has unlocked', () => {
    const first = new BodyScrollLockController(body);
    const second = new BodyScrollLockController(body);

    first.lock();
    second.lock();
    first.unlock();

    expect(body.style.overflow).toBe('hidden');
    expect(body.dataset['dialogScrollLockCount']).toBe('1');

    second.unlock();

    expect(body.style.overflow).toBe('auto');
  });

  it('recovers from a corrupted lock count', () => {
    body.dataset['dialogScrollLockCount'] = 'garbage';
    const lock = new BodyScrollLockController(body);

    lock.lock();
    expect(body.dataset['dialogScrollLockCount']).toBe('1');

    body.dataset['dialogScrollLockCount'] = 'garbage';
    lock.unlock();
    expect(body.style.overflow).toBe('auto');
  });

  it('does nothing when unlocking without a lock', () => {
    new BodyScrollLockController(body).unlock();

    expect(body.style.overflow).toBe('auto');
  });
});

describe('dialog helpers', () => {
  const createDialog = (
    overrides: Partial<HTMLDialogElement> = {}
  ): HTMLDialogElement => {
    const dialog = document.createElement('dialog');
    for (const [key, value] of Object.entries(overrides)) {
      Object.defineProperty(dialog, key, { value, configurable: true });
    }
    return dialog;
  };

  it('closes an open dialog with close()', () => {
    const close = vi.fn();
    const dialog = createDialog({ open: true, close });

    closeDialogElement(dialog);

    expect(close).toHaveBeenCalled();
  });

  it('removes the open attribute when the dialog is not open', () => {
    const dialog = createDialog();
    dialog.setAttribute('open', '');
    Object.defineProperty(dialog, 'open', { value: false });

    closeDialogElement(dialog);

    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('opens a dialog modally', () => {
    const showModal = vi.fn();
    const dialog = createDialog({ open: false, showModal });

    openDialogElement(dialog, vi.fn());

    expect(showModal).toHaveBeenCalled();
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('does not reopen an open dialog', () => {
    const showModal = vi.fn();
    const dialog = createDialog({ open: true, showModal });

    openDialogElement(dialog, vi.fn());

    expect(showModal).not.toHaveBeenCalled();
  });

  it('falls back to the open attribute when showModal fails', () => {
    const failure = new Error('not connected');
    const onError = vi.fn();
    const dialog = createDialog({
      open: false,
      showModal: () => {
        throw failure;
      },
    });

    openDialogElement(dialog, onError);

    expect(onError).toHaveBeenCalledWith(failure);
    expect(dialog.hasAttribute('open')).toBe(true);
  });

  it('falls back to the open attribute without showModal support', () => {
    const dialog = createDialog({
      open: false,
      showModal: undefined as unknown as () => void,
    });

    openDialogElement(dialog, vi.fn());

    expect(dialog.hasAttribute('open')).toBe(true);
  });
});
