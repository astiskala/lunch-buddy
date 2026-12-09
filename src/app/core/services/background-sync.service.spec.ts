import { TestBed } from '@angular/core/testing';
import {
  PLATFORM_ID,
  computed,
  provideZonelessChangeDetection,
  signal,
  WritableSignal,
} from '@angular/core';
import { vi, type Mock } from 'vitest';
import {
  createSpyObj as createSpyObject,
  type SpyObj as SpyObject,
} from '../../../test/vitest-spy';
import { createDeferred } from '../../../test/deferred';
import { BackgroundSyncService } from './background-sync.service';
import { LoggerService } from './logger.service';
import { AuthService } from './auth.service';
import { environment } from '../../../environments/environment';

interface PrivateApi {
  updateApiCredentials(apiKey: string | null): Promise<void>;
  getRegistration(): Promise<ServiceWorkerRegistration | null>;
}

interface PeriodicSyncSpies {
  getTags: Mock<() => Promise<string[]>>;
  register: Mock<
    (tag: string, options: { minInterval: number }) => Promise<void>
  >;
  unregister: Mock<(tag: string) => Promise<void>>;
}

interface SyncSpies {
  register: Mock<(tag: string) => Promise<void>>;
}

interface RegistrationFixture {
  registration: ServiceWorkerRegistration;
  workerPostMessage: Mock<(message: unknown) => void>;
  periodic?: PeriodicSyncSpies;
  sync?: SyncSpies;
}

interface RegistrationOverrides {
  periodicSync?: {
    getTags?: () => Promise<string[]>;
    register?: (tag: string, options: { minInterval: number }) => Promise<void>;
    unregister?: (tag: string) => Promise<void>;
  } | null;
  sync?: {
    register?: (tag: string) => Promise<void>;
  } | null;
  worker?: {
    postMessage?: (message: unknown) => void;
  };
}

describe('BackgroundSyncService', () => {
  type BudgetPreferencesPayload = Parameters<
    BackgroundSyncService['updateBudgetPreferences']
  >[0];
  let loggerSpy: SpyObject<LoggerService>;
  let authServiceSpy: SpyObject<AuthService>;
  let apiKeySignal: WritableSignal<string | null>;

  const setup = (platformId: object | string = 'browser') => {
    apiKeySignal = signal<string | null>(null);

    loggerSpy = createSpyObject<LoggerService>('LoggerService', [
      'debug',
      'info',
      'warn',
      'error',
    ]);

    authServiceSpy = createSpyObject<AuthService>('AuthService', [
      'getApiKey',
      'getApiKeySignal',
      'getConnectionIdSignal',
      'getApiBase',
      'getAuthMethod',
    ]);
    authServiceSpy.getApiKey.mockImplementation(() => apiKeySignal());
    authServiceSpy.getApiKeySignal.mockReturnValue(apiKeySignal.asReadonly());
    authServiceSpy.getConnectionIdSignal.mockReturnValue(
      computed(() => apiKeySignal())
    );
    authServiceSpy.getApiBase.mockReturnValue(environment.lunchmoneyApiBase);
    authServiceSpy.getAuthMethod.mockReturnValue('api-key');

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        BackgroundSyncService,
        { provide: LoggerService, useValue: loggerSpy },
        { provide: AuthService, useValue: authServiceSpy },
        { provide: PLATFORM_ID, useValue: platformId },
        provideZonelessChangeDetection(),
      ],
    });

    const service = TestBed.inject(BackgroundSyncService);
    return { service };
  };

  const createRegistration = (
    overrides: RegistrationOverrides = {}
  ): RegistrationFixture => {
    const workerPostMessage = overrides.worker?.postMessage
      ? vi.fn().mockImplementation(overrides.worker.postMessage)
      : vi.fn();

    const registration = {
      active: { postMessage: workerPostMessage } as unknown as ServiceWorker,
    } as ServiceWorkerRegistration;

    const fixture: RegistrationFixture = {
      registration,
      workerPostMessage,
    };

    if (overrides.periodicSync !== undefined) {
      const getTagsImpl =
        overrides.periodicSync?.getTags ?? (() => Promise.resolve([]));
      const registerImpl =
        overrides.periodicSync?.register ??
        ((_tag: string, _options: { minInterval: number }) =>
          Promise.resolve());
      const unregisterImpl =
        overrides.periodicSync?.unregister ??
        ((_tag: string) => Promise.resolve());

      const periodic: PeriodicSyncSpies = {
        getTags: vi.fn().mockImplementation(() => getTagsImpl()),
        register: vi
          .fn()
          .mockImplementation((tag: string, options: { minInterval: number }) =>
            registerImpl(tag, options)
          ),
        unregister: vi
          .fn()
          .mockImplementation((tag: string) => unregisterImpl(tag)),
      };

      (
        registration as unknown as { periodicSync: PeriodicSyncSpies }
      ).periodicSync = periodic;
      fixture.periodic = periodic;
    }

    if (overrides.sync !== undefined) {
      const registerImpl =
        overrides.sync?.register ?? ((_tag: string) => Promise.resolve());

      const sync: SyncSpies = {
        register: vi
          .fn()
          .mockImplementation((tag: string) => registerImpl(tag)),
      };

      (registration as unknown as { sync: SyncSpies }).sync = sync;
      fixture.sync = sync;
    }

    return fixture;
  };

  const expectPeriodicSync = (
    fixture: RegistrationFixture
  ): PeriodicSyncSpies => {
    expect(fixture.periodic).toBeDefined();
    if (!fixture.periodic) {
      throw new Error('Periodic sync spies not initialized');
    }

    return fixture.periodic;
  };

  const expectSyncManager = (fixture: RegistrationFixture): SyncSpies => {
    expect(fixture.sync).toBeDefined();
    if (!fixture.sync) {
      throw new Error('Sync manager spies not initialized');
    }

    return fixture.sync;
  };

  const baseBudgetPreferences: BudgetPreferencesPayload = {
    hiddenCategoryIds: [],
    notificationsEnabled: true,
    currency: null,
  };

  const updateBudgetPreferences = (
    service: BackgroundSyncService,
    overrides: Partial<BudgetPreferencesPayload> = {}
  ) =>
    service.updateBudgetPreferences({
      ...baseBudgetPreferences,
      ...overrides,
    });

  const mockGetRegistration = (
    privateApi: PrivateApi,
    fixture: RegistrationFixture
  ) =>
    vi
      .spyOn(privateApi, 'getRegistration')
      .mockResolvedValue(fixture.registration);

  const expectLatestLogCall = (
    calls: [string, unknown][],
    expectedMessage: string,
    missingMessage: string
  ) => {
    expect(calls.length).toBeGreaterThan(0);
    const latestCall = calls.at(-1);
    expect(latestCall).toBeDefined();
    if (!latestCall) {
      throw new Error(missingMessage);
    }

    const [message, value] = latestCall;
    expect(message).toBe(expectedMessage);
    expect(value).toEqual(expect.any(Error));
  };

  describe('on the server platform', () => {
    let service: BackgroundSyncService;

    beforeEach(() => {
      ({ service } = setup('server'));
    });

    it('creates the service', () => {
      expect(service).toBeTruthy();
    });

    it('skips browser-only work when updating preferences', async () => {
      const getRegistrationSpy = vi
        .spyOn(service as unknown as PrivateApi, 'getRegistration')
        .mockResolvedValue(null);

      await service.updateBudgetPreferences({
        hiddenCategoryIds: [1, 2],
        notificationsEnabled: true,
        currency: 'USD',
      });

      expect(getRegistrationSpy).not.toHaveBeenCalled();
    });

    it('reacts to api key emissions without throwing', () => {
      expect(() => {
        apiKeySignal.set('new-key');
      }).not.toThrow();
    });
  });

  describe('in the browser platform', () => {
    let service: BackgroundSyncService;
    let privateApi: PrivateApi;

    beforeEach(() => {
      ({ service } = setup('browser'));
      privateApi = service as unknown as PrivateApi;
    });

    it('pushes configuration updates and registers periodic sync', async () => {
      const fixture = createRegistration({ periodicSync: {} });

      mockGetRegistration(privateApi, fixture);

      await privateApi.updateApiCredentials('test-api-key');
      await updateBudgetPreferences(service, { currency: 'USD' });
      const messageCall = fixture.workerPostMessage.mock.calls.at(-1);
      expect(messageCall).toBeDefined();
      if (!messageCall) {
        throw new Error('Expected worker postMessage to be called');
      }
      const [lastMessage] = messageCall;
      const payload = lastMessage as {
        type: string;
        payload: {
          authMethod: string | null;
          apiKey: string | null;
          preferences: { notificationsEnabled: boolean };
        };
      };

      expect(payload.type).toBe('LUNCHBUDDY_CONFIG_UPDATE');
      expect(payload.payload.authMethod).toBe('api-key');
      expect(payload.payload.apiKey).toBe('test-api-key');
      expect(payload.payload.preferences.notificationsEnabled).toBe(true);

      const periodic = expectPeriodicSync(fixture);
      expect(periodic.getTags).toHaveBeenCalled();
      expect(periodic.register).toHaveBeenCalledWith(
        'lunchbuddy-daily-budget-sync',
        { minInterval: 86_400_000 }
      );
    });

    it('tells the worker to refresh tokens itself for OAuth', async () => {
      const fixture = createRegistration({ periodicSync: {} });
      mockGetRegistration(privateApi, fixture);
      authServiceSpy.getAuthMethod.mockReturnValue('oauth');

      await privateApi.updateApiCredentials('oauth-access-token');

      expect(fixture.workerPostMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            authMethod: 'oauth',
          }) as unknown,
        })
      );
    });

    it('unregisters periodic sync when notifications are disabled', async () => {
      const fixture = createRegistration({
        periodicSync: {
          getTags: () => Promise.resolve(['lunchbuddy-daily-budget-sync']),
        },
      });

      mockGetRegistration(privateApi, fixture);

      await privateApi.updateApiCredentials('valid-key');
      await updateBudgetPreferences(service, { notificationsEnabled: false });

      const periodic = expectPeriodicSync(fixture);
      expect(periodic.getTags).toHaveBeenCalled();
      expect(periodic.unregister).toHaveBeenCalledWith(
        'lunchbuddy-daily-budget-sync'
      );
    });

    it('logs when unregistering periodic sync fails', async () => {
      const fixture = createRegistration({
        periodicSync: {
          getTags: () => Promise.reject(new Error('unregister failed')),
        },
      });

      mockGetRegistration(privateApi, fixture);

      await privateApi.updateApiCredentials('api-key');
      await updateBudgetPreferences(service, { notificationsEnabled: false });

      expectLatestLogCall(
        loggerSpy.warn.mock.calls as [string, unknown][],
        'BackgroundSyncService: failed to unregister periodic sync',
        'Expected warn logger to be called'
      );
    });

    it('falls back to one-off sync when periodic sync is unavailable', async () => {
      const fixture = createRegistration({
        periodicSync: {
          getTags: () => Promise.reject(new Error('periodic sync unavailable')),
        },
        sync: {},
      });

      mockGetRegistration(privateApi, fixture);

      await privateApi.updateApiCredentials('api-key');
      await updateBudgetPreferences(service);

      expectLatestLogCall(
        loggerSpy.warn.mock.calls as [string, unknown][],
        'BackgroundSyncService: periodic sync unavailable',
        'Expected warn logger to be called'
      );

      const sync = expectSyncManager(fixture);
      expect(sync.register).toHaveBeenCalledWith(
        'lunchbuddy-daily-budget-sync'
      );
    });

    it('logs when registering a fallback sync fails', async () => {
      const fixture = createRegistration({
        periodicSync: {
          getTags: () => Promise.reject(new Error('periodic sync unavailable')),
        },
        sync: {
          register: () => Promise.reject(new Error('sync failed')),
        },
      });

      mockGetRegistration(privateApi, fixture);

      await privateApi.updateApiCredentials('api-key');
      await updateBudgetPreferences(service);

      expectLatestLogCall(
        loggerSpy.warn.mock.calls as [string, unknown][],
        'BackgroundSyncService: sync registration failed',
        'Expected warn logger to be called'
      );
    });

    it('logs when posting configuration to the worker fails', async () => {
      const fixture = createRegistration({
        worker: {
          postMessage: () => {
            throw new Error('postMessage failed');
          },
        },
      });

      mockGetRegistration(privateApi, fixture);

      await privateApi.updateApiCredentials('any-key');

      expectLatestLogCall(
        loggerSpy.error.mock.calls as [string, unknown][],
        'BackgroundSyncService: failed to post config to service worker',
        'Expected error logger to be called'
      );
    });

    it('waits for service worker readiness when none are registered yet', async () => {
      const readyDeferred = createDeferred<ServiceWorkerRegistration>();
      const registration = { scope: '/ready' } as ServiceWorkerRegistration;
      const serviceWorkerDescriptor = Object.getOwnPropertyDescriptor(
        navigator,
        'serviceWorker'
      );

      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          getRegistration: vi.fn().mockResolvedValue(null),
          ready: readyDeferred.promise,
        },
      });

      try {
        const resultPromise = privateApi.getRegistration();
        readyDeferred.resolve(registration);
        const result = await resultPromise;

        expect(result).toBe(registration);
      } finally {
        if (serviceWorkerDescriptor) {
          Object.defineProperty(
            navigator,
            'serviceWorker',
            serviceWorkerDescriptor
          );
        } else {
          Reflect.deleteProperty(navigator, 'serviceWorker');
        }
      }
    });

    describe('without a usable worker or sync API', () => {
      const withServiceWorker = async (
        value: unknown,
        run: () => Promise<void>
      ) => {
        const descriptor = Object.getOwnPropertyDescriptor(
          navigator,
          'serviceWorker'
        );
        Object.defineProperty(navigator, 'serviceWorker', {
          configurable: true,
          value,
        });
        try {
          await run();
        } finally {
          if (descriptor) {
            Object.defineProperty(navigator, 'serviceWorker', descriptor);
          } else {
            Reflect.deleteProperty(navigator, 'serviceWorker');
          }
        }
      };

      it('skips posting when the registration has no worker', async () => {
        const registration = {} as ServiceWorkerRegistration;
        vi.spyOn(privateApi, 'getRegistration').mockResolvedValue(registration);

        await expect(
          updateBudgetPreferences(service, {})
        ).resolves.toBeUndefined();
      });

      it('does nothing when neither periodic nor one-off sync exist', async () => {
        const fixture = createRegistration();
        mockGetRegistration(privateApi, fixture);

        await privateApi.updateApiCredentials('key');
        await updateBudgetPreferences(service, {});

        expect(fixture.workerPostMessage).toHaveBeenCalled();
        expect(loggerSpy.warn.mock.calls).toEqual([]);
      });

      it('skips unregistering when periodic sync is unsupported', async () => {
        const fixture = createRegistration({ sync: {} });
        mockGetRegistration(privateApi, fixture);

        await updateBudgetPreferences(service, { notificationsEnabled: false });

        expect(expectSyncManager(fixture).register).not.toHaveBeenCalled();
      });

      it('uses an existing registration and caches it', async () => {
        const registration = { scope: '/' } as ServiceWorkerRegistration;
        const getRegistration = vi.fn().mockResolvedValue(registration);

        await withServiceWorker({ getRegistration }, async () => {
          expect(await privateApi.getRegistration()).toBe(registration);
          expect(await privateApi.getRegistration()).toBe(registration);
        });

        expect(getRegistration).toHaveBeenCalledTimes(1);
      });

      it('retries later when no registration can be found', async () => {
        const getRegistration = vi
          .fn()
          .mockRejectedValueOnce(new Error('denied'))
          .mockResolvedValue({ scope: '/' });

        await withServiceWorker(
          { getRegistration, ready: Promise.reject(new Error('no worker')) },
          async () => {
            expect(await privateApi.getRegistration()).toBeNull();
            expect(await privateApi.getRegistration()).toEqual({ scope: '/' });
          }
        );
      });

      it('returns null when service workers are unsupported', async () => {
        const descriptor = Object.getOwnPropertyDescriptor(
          navigator,
          'serviceWorker'
        );
        Reflect.deleteProperty(navigator, 'serviceWorker');
        try {
          expect('serviceWorker' in navigator).toBe(false);
          expect(await privateApi.getRegistration()).toBeNull();
        } finally {
          if (descriptor) {
            Object.defineProperty(navigator, 'serviceWorker', descriptor);
          }
        }
      });
    });
  });
});
