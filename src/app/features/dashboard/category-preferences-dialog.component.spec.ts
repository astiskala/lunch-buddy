import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { CategoryPreferencesDialogComponent } from './category-preferences-dialog.component';
import { BudgetProgress } from '../../core/models/lunchmoney.types';
import { CategoryPreferences } from '../../shared/services/budget.service';
import { PushNotificationService } from '../../shared/services/push-notification.service';
import { vi, type Mock } from 'vitest';
import { buildBudgetProgress } from '../../../test/budget-progress.fixture';
import { LoggerService } from '../../core/services/logger.service';
import { VersionService } from '../../core/services/version.service';
import { DiagnosticsService } from '../../core/services/diagnostics.service';

const createToggleEvent = (checked: boolean): Event =>
  ({
    target: Object.assign(document.createElement('input'), {
      type: 'checkbox',
      checked,
    }),
  }) as unknown as Event;

const buildCategory = (id: number, name: string): BudgetProgress =>
  buildBudgetProgress({ categoryId: id, categoryName: name });

describe('CategoryPreferencesDialogComponent notifications', () => {
  let fixture: ComponentFixture<CategoryPreferencesDialogComponent>;
  let component: CategoryPreferencesDialogComponent;
  let ensurePermissionSpy: Mock;

  beforeEach(async () => {
    ensurePermissionSpy = vi.fn().mockResolvedValue({ granted: true });

    await TestBed.configureTestingModule({
      imports: [CategoryPreferencesDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: PushNotificationService,
          useValue: {
            ensurePermission: ensurePermissionSpy,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CategoryPreferencesDialogComponent);
    component = fixture.componentInstance;
  });

  it('requests permission when enabling notifications', async () => {
    const event = createToggleEvent(true);

    await component.handleNotificationsChange(event);

    expect(ensurePermissionSpy).toHaveBeenCalled();
    expect(component.notificationsEnabled()).toBe(true);
    expect(component.notificationError()).toBeNull();
  });

  it('reverts the toggle when permission is denied', async () => {
    ensurePermissionSpy.mockResolvedValue({
      granted: false,
      denialReason: 'denied-by-browser',
    });
    const event = createToggleEvent(true);
    const input = event.target as HTMLInputElement;

    await component.handleNotificationsChange(event);

    expect(ensurePermissionSpy).toHaveBeenCalled();
    expect(component.notificationsEnabled()).toBe(false);
    expect(input.checked).toBe(false);
    expect(component.notificationError()?.message).toContain(
      'blocked this notification request'
    );
    expect(component.notificationError()?.links.length).toBeGreaterThan(0);
  });

  it('shows user-denied message when permission denied by user', async () => {
    ensurePermissionSpy.mockResolvedValue({
      granted: false,
      denialReason: 'denied-by-user',
    });
    const event = createToggleEvent(true);

    await component.handleNotificationsChange(event);

    expect(component.notificationError()?.message).toContain(
      'You denied the notification permission'
    );
    expect(component.notificationError()?.links.length).toBeGreaterThan(0);
  });

  it('clears error message when disabling notifications', async () => {
    component.notificationError.set({
      message: 'Some previous error',
      links: [],
    });
    component.notificationsEnabled.set(true);
    const event = createToggleEvent(false);

    await component.handleNotificationsChange(event);

    expect(component.notificationError()).toBeNull();
  });

  it('does not request permission when disabling notifications', async () => {
    component.notificationsEnabled.set(true);
    const event = createToggleEvent(false);

    await component.handleNotificationsChange(event);

    expect(ensurePermissionSpy).not.toHaveBeenCalled();
    expect(component.notificationsEnabled()).toBe(false);
  });
});

describe('CategoryPreferencesDialogComponent', () => {
  let fixture: ComponentFixture<CategoryPreferencesDialogComponent>;
  let component: CategoryPreferencesDialogComponent;
  let ensurePermissionSpy: Mock;
  let loggerSpy: {
    info: Mock;
    error: Mock;
    debug: Mock;
    warn: Mock;
  };
  let diagnosticsStub: {
    isEnabled: ReturnType<typeof signal<boolean>>;
    session: ReturnType<
      typeof signal<{
        supportCode: string;
        sessionId: string;
        writeKey: string;
        expiresAt: number;
      } | null>
    >;
    enable: Mock;
    disable: Mock;
    flush: Mock;
    log: Mock;
  };

  const basePreferences: CategoryPreferences = {
    customOrder: [1],
    hiddenCategoryIds: [2],
    notificationsEnabled: true,
    includeAllTransactions: false,
    hideGroupedCategories: true,
  };

  const setRequiredInputs = (): void => {
    fixture.componentRef.setInput('open', false);
    fixture.componentRef.setInput('items', [buildCategory(1, 'Food')]);
    fixture.componentRef.setInput('hiddenItems', [buildCategory(2, 'Rent')]);
    fixture.componentRef.setInput('preferences', basePreferences);
  };

  beforeEach(async () => {
    ensurePermissionSpy = vi.fn().mockResolvedValue({ granted: true });
    loggerSpy = {
      info: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
    };
    diagnosticsStub = {
      isEnabled: signal(false),
      session: signal(null),
      enable: vi.fn().mockResolvedValue(undefined),
      disable: vi.fn().mockResolvedValue(undefined),
      flush: vi.fn().mockResolvedValue(undefined),
      log: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [CategoryPreferencesDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: PushNotificationService,
          useValue: {
            ensurePermission: ensurePermissionSpy,
          },
        },
        { provide: LoggerService, useValue: loggerSpy },
        { provide: VersionService, useValue: { getVersion: () => 'test' } },
        { provide: DiagnosticsService, useValue: diagnosticsStub },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CategoryPreferencesDialogComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    document.body.style.overflow = '';
    document.body.style.touchAction = '';
    delete document.body.dataset['dialogScrollLockCount'];
    delete document.body.dataset['dialogOriginalOverflow'];
    delete document.body.dataset['dialogOriginalTouchAction'];
  });

  it('initializes local state from preferences on init', () => {
    setRequiredInputs();
    fixture.detectChanges();

    expect(component.orderedIds()).toEqual(basePreferences.customOrder);
    expect([...component.hiddenIds()]).toEqual(
      basePreferences.hiddenCategoryIds
    );
    expect(component.notificationsEnabled()).toBe(true);
    expect(component.includeAllTransactions()).toBe(false);
    expect(component.hideGroupedCategories()).toBe(true);
  });

  it('emits normalized preferences on save', () => {
    fixture.componentRef.setInput('open', false);
    fixture.componentRef.setInput('items', [
      buildCategory(1, 'Food'),
      buildCategory(2, 'Travel'),
    ]);
    fixture.componentRef.setInput('hiddenItems', [buildCategory(3, 'Rent')]);
    fixture.componentRef.setInput('preferences', basePreferences);

    component.orderedIds.set([2]);
    component.hiddenIds.set(new Set([3]));
    component.notificationsEnabled.set(true);
    component.includeAllTransactions.set(false);
    component.hideGroupedCategories.set(true);

    const preferencesSpy = vi.spyOn(component.preferencesChange, 'emit');
    const closeSpy = vi.spyOn(component.dialogClose, 'emit');

    component.handleSave();

    expect(preferencesSpy).toHaveBeenCalledWith({
      customOrder: [2, 1, 3],
      hiddenCategoryIds: [3],
      notificationsEnabled: true,
      includeAllTransactions: false,
      hideGroupedCategories: true,
    });
    expect(closeSpy).toHaveBeenCalled();
  });

  it('emits custom period request and closes dialog', () => {
    const closeSpy = vi.spyOn(component.dialogClose, 'emit');
    const customPeriodSpy = vi.spyOn(component.customPeriodRequested, 'emit');

    component.handleCustomPeriodRequest();

    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(customPeriodSpy).toHaveBeenCalledTimes(1);
  });

  it('hides custom period setting when not applicable', () => {
    setRequiredInputs();
    fixture.componentRef.setInput('showCustomPeriodSetting', false);

    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).not.toContain('Custom budget period');
    expect(host.querySelector('.custom-period-button')).toBeNull();
  });

  it('shows custom period setting when applicable', () => {
    setRequiredInputs();
    fixture.componentRef.setInput('showCustomPeriodSetting', true);

    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('Custom budget period');
    expect(host.querySelector('.custom-period-button')).not.toBeNull();
  });

  it('resets preferences to defaults', () => {
    component.orderedIds.set([1]);
    component.hiddenIds.set(new Set([2]));
    component.notificationsEnabled.set(true);
    component.includeAllTransactions.set(false);
    component.hideGroupedCategories.set(true);

    component.resetPreferences();

    expect(component.orderedIds()).toEqual([]);
    expect(component.hiddenIds().size).toBe(0);
    expect(component.notificationsEnabled()).toBe(false);
    expect(component.includeAllTransactions()).toBe(true);
    expect(component.hideGroupedCategories()).toBe(false);
  });

  it('moves visible category ordering in both directions and clamps at boundaries', () => {
    setRequiredInputs();
    fixture.detectChanges();

    expect(component.visibleCategories().map(item => item.categoryId)).toEqual([
      1,
    ]);

    component.moveCategory(2, -1);
    expect(component.visibleCategories().map(item => item.categoryId)).toEqual([
      1,
    ]);

    component.toggleVisibility(2);
    expect(component.visibleCategories().map(item => item.categoryId)).toEqual([
      2, 1,
    ]);

    component.moveCategory(2, -1);
    expect(component.visibleCategories().map(item => item.categoryId)).toEqual([
      2, 1,
    ]);

    component.moveCategory(2, -1);
    expect(component.visibleCategories().map(item => item.categoryId)).toEqual([
      2, 1,
    ]);

    component.moveCategory(2, 1);
    expect(component.visibleCategories().map(item => item.categoryId)).toEqual([
      1, 2,
    ]);
  });

  it('toggles category visibility in and out of hidden set', () => {
    component.hiddenIds.set(new Set());

    component.toggleVisibility(1);
    expect(component.hiddenIds().has(1)).toBe(true);

    component.toggleVisibility(1);
    expect(component.hiddenIds().has(1)).toBe(false);
  });

  it('emits close without saving when handleClose is called', () => {
    const closeSpy = vi.spyOn(component.dialogClose, 'emit');

    component.handleClose();

    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('updates include-all-transactions and hide-grouped toggles from events', () => {
    component.handleIncludeAllTransactionsChange(createToggleEvent(false));
    expect(component.includeAllTransactions()).toBe(false);

    component.handleHideGroupedCategoriesChange(createToggleEvent(true));
    expect(component.hideGroupedCategories()).toBe(true);
  });

  it('reports move eligibility from list indexes', () => {
    setRequiredInputs();
    fixture.detectChanges();
    component.toggleVisibility(2);

    expect(component.canMoveUp(0)).toBe(false);
    expect(component.canMoveUp(1)).toBe(true);
    expect(component.canMoveDown(0)).toBe(true);
    expect(component.canMoveDown(1)).toBe(false);
  });

  it('enables diagnostics when diagnostics toggle is checked', async () => {
    await component.toggleDiagnostics(createToggleEvent(true));

    expect(diagnosticsStub.enable).toHaveBeenCalledTimes(1);
    expect(diagnosticsStub.disable).not.toHaveBeenCalled();
  });

  it('disables diagnostics when diagnostics toggle is unchecked', async () => {
    await component.toggleDiagnostics(createToggleEvent(false));

    expect(diagnosticsStub.disable).toHaveBeenCalledTimes(1);
    expect(diagnosticsStub.enable).not.toHaveBeenCalled();
  });

  it('copies support code to clipboard when a diagnostics session exists', async () => {
    diagnosticsStub.session.set({
      supportCode: 'SUP-123',
      sessionId: 'session',
      writeKey: 'write',
      expiresAt: Date.now() + 1000,
    });
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: writeTextSpy },
      configurable: true,
    });

    await component.copySupportCode();

    expect(writeTextSpy).toHaveBeenCalledWith('SUP-123');
    expect(loggerSpy.info).toHaveBeenCalledWith(
      'Support code copied to clipboard'
    );
  });

  it('does not attempt clipboard write when there is no diagnostics session', async () => {
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: writeTextSpy },
      configurable: true,
    });

    await component.copySupportCode();

    expect(writeTextSpy).not.toHaveBeenCalled();
  });

  it('logs clipboard failures while copying support code', async () => {
    diagnosticsStub.session.set({
      supportCode: 'SUP-456',
      sessionId: 'session',
      writeKey: 'write',
      expiresAt: Date.now() + 1000,
    });
    const writeTextSpy = vi
      .fn()
      .mockRejectedValue(new Error('clipboard not available'));
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText: writeTextSpy },
      configurable: true,
    });

    await component.copySupportCode();

    expect(loggerSpy.error).toHaveBeenCalledWith(
      'Failed to copy support code',
      expect.any(Error)
    );
  });

  it('flushes logs and logs success', async () => {
    await component.flushLogs();

    expect(diagnosticsStub.flush).toHaveBeenCalledTimes(1);
    expect(loggerSpy.info).toHaveBeenCalledWith('Logs sent successfully');
  });

  it('disables diagnostics and deletes logs when user confirms', async () => {
    const confirmSpy = vi.spyOn(globalThis, 'confirm').mockReturnValue(true);

    await component.disableAndDeleteLogs();

    expect(confirmSpy).toHaveBeenCalled();
    expect(diagnosticsStub.disable).toHaveBeenCalledWith(true);
    expect(loggerSpy.info).toHaveBeenCalledWith(
      'Diagnostics disabled and logs deleted'
    );
  });

  it('does not disable diagnostics when user cancels delete confirmation', async () => {
    const confirmSpy = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);

    await component.disableAndDeleteLogs();

    expect(confirmSpy).toHaveBeenCalled();
    expect(diagnosticsStub.disable).not.toHaveBeenCalled();
  });

  it('keeps visible categories collapsed by default and toggles open state', () => {
    expect(component.visibleCategoriesExpanded()).toBe(false);

    component.toggleVisibleCategoriesSection();
    expect(component.visibleCategoriesExpanded()).toBe(true);

    component.toggleVisibleCategoriesSection();
    expect(component.visibleCategoriesExpanded()).toBe(false);
  });

  it('locks body scroll while the dialog is open and restores it when closed', () => {
    document.body.style.overflow = 'auto';
    document.body.style.touchAction = 'pan-y';
    setRequiredInputs();

    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();

    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.touchAction).toBe('none');
    expect(document.body.dataset['dialogScrollLockCount']).toBe('1');

    fixture.componentRef.setInput('open', false);
    fixture.detectChanges();

    expect(document.body.style.overflow).toBe('auto');
    expect(document.body.style.touchAction).toBe('pan-y');
    expect(Object.hasOwn(document.body.dataset, 'dialogScrollLockCount')).toBe(
      false
    );
  });

  it('releases body scroll lock when destroyed while open', () => {
    document.body.style.overflow = 'visible';
    document.body.style.touchAction = 'auto';
    setRequiredInputs();

    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    expect(document.body.style.overflow).toBe('hidden');

    fixture.destroy();

    expect(document.body.style.overflow).toBe('visible');
    expect(document.body.style.touchAction).toBe('auto');
    expect(Object.hasOwn(document.body.dataset, 'dialogScrollLockCount')).toBe(
      false
    );
  });

  describe('rendered dialog', () => {
    const host = () => fixture.nativeElement as HTMLElement;
    const button = (label: string) => {
      const element = host().querySelector<HTMLButtonElement>(
        `button[aria-label="${CSS.escape(label)}"]`
      );
      if (!element) {
        throw new Error(`No button labelled "${label}"`);
      }
      return element;
    };
    const buttonWithText = (text: string) => {
      const element = [...host().querySelectorAll('button')].find(candidate =>
        candidate.textContent.includes(text)
      );
      if (!element) {
        throw new Error(`No button containing "${text}"`);
      }
      return element;
    };
    const toggle = (label: string) => {
      const input = host().querySelector<HTMLInputElement>(
        `label[aria-label="${CSS.escape(label)}"] input`
      );
      if (!input) {
        throw new Error(`No toggle labelled "${label}"`);
      }
      return input;
    };
    const flip = (input: HTMLInputElement) => {
      input.checked = !input.checked;
      input.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    const render = () => {
      const items = [
        buildBudgetProgress({
          categoryId: 1,
          categoryName: 'Food',
          categoryGroupName: 'Living',
        }),
        buildCategory(3, 'Fun'),
      ];
      const hiddenItems = [
        buildBudgetProgress({
          categoryId: 2,
          categoryName: 'Rent',
          categoryGroupName: 'Home',
        }),
      ];
      fixture.componentRef.setInput('open', true);
      fixture.componentRef.setInput('items', items);
      fixture.componentRef.setInput('hiddenItems', hiddenItems);
      fixture.componentRef.setInput('preferences', basePreferences);
      fixture.detectChanges();
    };

    it('reflects preferences in the toggles and saves changes made in them', () => {
      render();
      const saved = vi.fn();
      component.preferencesChange.subscribe(saved);

      expect(toggle('Include pending transactions').checked).toBe(false);
      expect(toggle('Hide grouped categories').checked).toBe(true);
      expect(host().querySelector('.version')?.textContent).toContain('test');

      flip(toggle('Include pending transactions'));
      flip(toggle('Hide grouped categories'));
      buttonWithText('Save').click();

      expect(saved).toHaveBeenCalledWith(
        expect.objectContaining({
          includeAllTransactions: true,
          hideGroupedCategories: false,
        })
      );
    });

    it('closes from the close button, cancel button and escape key', () => {
      render();
      const closed = vi.fn();
      component.dialogClose.subscribe(closed);

      button('Close dialog').click();
      buttonWithText('Cancel').click();
      host().querySelector('dialog')?.dispatchEvent(new Event('cancel'));

      expect(closed).toHaveBeenCalledTimes(3);
    });

    it('requests a custom period from the settings', () => {
      render();
      fixture.componentRef.setInput('showCustomPeriodSetting', true);
      fixture.detectChanges();
      const requested = vi.fn();
      component.customPeriodRequested.subscribe(requested);

      buttonWithText('Change period').click();

      expect(requested).toHaveBeenCalled();
    });

    it('reorders, hides and restores categories', () => {
      render();
      const names = () =>
        [
          ...host().querySelectorAll(
            ':scope #visible-categories-list .category-name'
          ),
        ].map(element => element.textContent.trim());

      expect(host().querySelector('#visible-categories-list')).toBeNull();
      const sectionToggle =
        host().querySelector<HTMLButtonElement>('.section-toggle');
      expect(sectionToggle?.textContent).toContain('Category settings (2)');
      expect(sectionToggle?.textContent).toContain('▼');

      sectionToggle?.click();
      fixture.detectChanges();

      expect(sectionToggle?.getAttribute('aria-expanded')).toBe('true');
      expect(names()).toEqual(['Food', 'Fun']);
      expect(host().querySelector('.category-group')?.textContent).toContain(
        'Living'
      );
      expect(button('Move Food up').disabled).toBe(true);
      expect(button('Move Fun down').disabled).toBe(true);

      button('Move Food down').click();
      fixture.detectChanges();
      expect(names()).toEqual(['Fun', 'Food']);

      button('Move Food up').click();
      fixture.detectChanges();
      expect(names()).toEqual(['Food', 'Fun']);

      button('Hide Fun').click();
      fixture.detectChanges();
      expect(names()).toEqual(['Food']);
      expect(
        [
          ...host().querySelectorAll(
            ':scope .category-item.hidden .category-name'
          ),
        ].map(element => element.textContent.trim())
      ).toEqual(['Fun', 'Rent']);
      expect(host().textContent).toContain('Hidden categories (2)');

      button('Show Rent').click();
      button('Show Fun').click();
      fixture.detectChanges();
      expect(names()).toEqual(['Food', 'Fun', 'Rent']);
      expect(host().textContent).not.toContain('Hidden categories');

      buttonWithText('Reset category defaults').click();
      fixture.detectChanges();
      expect(toggle('Include pending transactions').checked).toBe(true);
    });

    it('shows notification errors with help links', async () => {
      ensurePermissionSpy.mockResolvedValue({
        granted: false,
        denialReason: 'denied-by-browser',
      });
      render();
      const input = toggle('Push notifications');
      input.checked = false;
      fixture.detectChanges();

      flip(input);
      await vi.waitFor(() => {
        expect(component.notificationError()).not.toBeNull();
      });
      fixture.detectChanges();

      const alert = host().querySelector('[role="alert"]');
      expect(
        alert?.querySelector('.notification-error-message')?.textContent
      ).toContain('blocked');
      expect(
        alert?.querySelectorAll(':scope .notification-error-links a').length
      ).toBeGreaterThan(0);
      expect(input.checked).toBe(false);
      expect(diagnosticsStub.log).toHaveBeenCalledWith(
        'warn',
        'push',
        'Push notification permission denied in settings',
        expect.objectContaining({ denialReason: 'denied-by-browser' })
      );
    });

    it.each([
      ['not-supported', 'not supported in this browser', 'not-supported'],
      ['request-failed', 'Failed to request', 'request-failed'],
      [undefined, 'could not be enabled', 'unknown'],
    ] as const)(
      'explains other permission failures (%s)',
      async (denialReason, expectedMessage, loggedReason) => {
        ensurePermissionSpy.mockResolvedValue({ granted: false, denialReason });
        render();

        await component.handleNotificationsChange(createToggleEvent(true));
        fixture.detectChanges();

        expect(
          host().querySelector('.notification-error-message')?.textContent
        ).toContain(expectedMessage);
        expect(host().querySelector('.notification-error-links')).toBeNull();
        expect(diagnosticsStub.log).toHaveBeenCalledWith(
          'warn',
          'push',
          expect.any(String),
          expect.objectContaining({ denialReason: loggedReason })
        );
      }
    );

    it('reports an unexpected error while enabling notifications', async () => {
      ensurePermissionSpy.mockRejectedValue(new Error('boom'));
      render();
      const event = createToggleEvent(true);

      await component.handleNotificationsChange(event);
      fixture.detectChanges();

      expect(loggerSpy.error).toHaveBeenCalledWith(
        'Failed to enable push notifications',
        expect.any(Error)
      );
      expect(component.notificationsEnabled()).toBe(false);
      expect((event.target as HTMLInputElement).checked).toBe(false);
      expect(
        host().querySelector('.notification-error-message')?.textContent
      ).toContain('unexpected error');
    });

    it('shows diagnostics controls while a session is active', async () => {
      diagnosticsStub.isEnabled.set(true);
      diagnosticsStub.session.set({
        supportCode: 'ABC-123',
        sessionId: 's',
        writeKey: 'k',
        expiresAt: Date.now() + 60_000,
      });
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
      render();

      try {
        expect(host().querySelector('.support-code')?.textContent).toBe(
          'ABC-123'
        );

        button('Copy support code').click();
        buttonWithText('Send logs now').click();
        buttonWithText('Disable & delete logs').click();
        await vi.waitFor(() => {
          expect(diagnosticsStub.disable).toHaveBeenCalledWith(true);
        });

        expect(writeText).toHaveBeenCalledWith('ABC-123');
        expect(diagnosticsStub.flush).toHaveBeenCalled();

        flip(toggle('Enable diagnostic logging'));
        await vi.waitFor(() => {
          expect(diagnosticsStub.disable).toHaveBeenCalledWith();
        });
      } finally {
        vi.restoreAllMocks();
      }
    });

    it('hides diagnostics controls without a session', () => {
      diagnosticsStub.isEnabled.set(true);
      render();

      expect(host().querySelector('.diagnostics-controls')).toBeNull();
    });
  });
});
