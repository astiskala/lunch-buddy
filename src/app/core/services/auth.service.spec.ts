import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { filter, firstValueFrom } from 'rxjs';
import { vi } from 'vitest';
import { FakeCredentialStore } from '../../../test/fake-credential-store';
import { AuthService } from './auth.service';
import { CredentialStore } from './credential-store.service';
import { LoggerService } from './logger.service';
import { SiteDataService } from './site-data.service';

const LEGACY_KEY = 'lunchbuddy_api_key';
const TEST_API_KEY = 'test-api-key-12345';

describe('AuthService with an API key', () => {
  type RuntimeGlobals = typeof globalThis & {
    NG_APP_LUNCHMONEY_API_KEY?: string;
    NG_APP_LUNCHMONEY_API_BASE?: string;
  };

  let store: FakeCredentialStore;
  let siteDataService: { clearSiteData: ReturnType<typeof vi.fn> };

  const createService = async (platformId = 'browser') => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: PLATFORM_ID, useValue: platformId },
        { provide: CredentialStore, useValue: store },
        { provide: SiteDataService, useValue: siteDataService },
      ],
    });
    const service = TestBed.inject(AuthService);
    // Let the stored credentials load.
    await service.isConnected();
    return service;
  };

  const setRuntime = (values: { apiKey?: string; apiBase?: string }): void => {
    const runtime = globalThis as RuntimeGlobals;
    runtime.NG_APP_LUNCHMONEY_API_KEY = values.apiKey;
    runtime.NG_APP_LUNCHMONEY_API_BASE = values.apiBase;
  };

  beforeEach(() => {
    localStorage.clear();
    store = new FakeCredentialStore();
    siteDataService = {
      clearSiteData: vi.fn().mockImplementation(() => {
        localStorage.clear();
        return Promise.resolve();
      }),
    };
  });

  afterEach(() => {
    localStorage.clear();
    const runtime = globalThis as RuntimeGlobals;
    delete runtime.NG_APP_LUNCHMONEY_API_KEY;
    delete runtime.NG_APP_LUNCHMONEY_API_BASE;
  });

  it('is signed out when nothing is stored', async () => {
    const service = await createService();

    expect(service.getApiKey()).toBeNull();
    expect(await service.isConnected()).toBe(false);
    expect(await service.getAccessToken()).toBeNull();
  });

  it('restores an API key from IndexedDB', async () => {
    store.apiKey = TEST_API_KEY;
    const service = await createService();

    expect(service.getApiKey()).toBe(TEST_API_KEY);
    expect(service.getAuthMethod()).toBe('api-key');
    expect(service.getConnectionIdSignal()()).toBe(`api-key:${TEST_API_KEY}`);
    expect(await service.getAccessToken()).toBe(TEST_API_KEY);
  });

  describe('moving an API key saved by an earlier version', () => {
    it('moves it from localStorage to IndexedDB', async () => {
      localStorage.setItem(LEGACY_KEY, TEST_API_KEY);

      const service = await createService();

      expect(service.getApiKey()).toBe(TEST_API_KEY);
      expect(await service.isConnected()).toBe(true);
      expect(store.apiKey).toBe(TEST_API_KEY);
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });

    it('keeps the key in localStorage when IndexedDB is unusable', async () => {
      localStorage.setItem(LEGACY_KEY, TEST_API_KEY);
      store.available = false;

      const service = await createService();

      expect(service.getApiKey()).toBe(TEST_API_KEY);
      expect(localStorage.getItem(LEGACY_KEY)).toBe(TEST_API_KEY);
    });

    it('retries on the next load after a failed write', async () => {
      localStorage.setItem(LEGACY_KEY, TEST_API_KEY);
      store.failWrites = true;
      await createService();
      expect(localStorage.getItem(LEGACY_KEY)).toBe(TEST_API_KEY);

      store.failWrites = false;
      const service = await createService();

      expect(service.getApiKey()).toBe(TEST_API_KEY);
      expect(store.apiKey).toBe(TEST_API_KEY);
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });

    it('prefers what IndexedDB already holds', async () => {
      store.apiKey = TEST_API_KEY;
      localStorage.setItem(LEGACY_KEY, 'older-api-key-67890');

      const service = await createService();

      expect(service.getApiKey()).toBe(TEST_API_KEY);
      expect(store.writeApiKey).not.toHaveBeenCalled();
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });

    it('logs when the old key cannot be read', async () => {
      const errorSpy = vi
        .spyOn(LoggerService.prototype, 'error')
        .mockImplementation(() => {});
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('denied');
      });

      try {
        const service = await createService();

        expect(service.getApiKey()).toBeNull();
        expect(errorSpy).toHaveBeenCalledWith(
          'AuthService: failed to read saved API key',
          expect.any(Error)
        );
      } finally {
        vi.restoreAllMocks();
      }
    });

    it('logs when the old key cannot be removed', async () => {
      localStorage.setItem(LEGACY_KEY, TEST_API_KEY);
      const errorSpy = vi
        .spyOn(LoggerService.prototype, 'error')
        .mockImplementation(() => {});
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('denied');
      });

      try {
        const service = await createService();

        expect(service.getApiKey()).toBe(TEST_API_KEY);
        expect(errorSpy).toHaveBeenCalledWith(
          'AuthService: failed to remove old credentials',
          expect.any(Error)
        );
      } finally {
        vi.restoreAllMocks();
      }
    });
  });

  describe('mock API keys', () => {
    it('drops a stored mock key when the API base is real', async () => {
      store.apiKey = 'mock-api-key-12345';
      localStorage.setItem(LEGACY_KEY, 'mock-api-key-12345');
      setRuntime({ apiBase: 'https://api.lunchmoney.dev/v2' });

      const service = await createService();

      expect(service.getApiKey()).toBeNull();
      expect(store.apiKey).toBeUndefined();
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });

    it('ignores a mock runtime key when the API base is real', async () => {
      setRuntime({
        apiKey: 'mock-api-key-12345',
        apiBase: 'https://api.lunchmoney.dev/v2',
      });

      const service = await createService();

      expect(service.getApiKey()).toBeNull();
    });

    it('uses a mock runtime key against the mock API', async () => {
      setRuntime({ apiKey: 'mock-api-key-12345', apiBase: '/v2' });

      const service = await createService();

      expect(service.getApiKey()).toBe('mock-api-key-12345');
    });
  });

  it('uses the runtime key without saving it, until sign-out', async () => {
    setRuntime({ apiKey: TEST_API_KEY });
    const service = await createService();

    expect(await service.getAccessToken()).toBe(TEST_API_KEY);
    expect(store.writeApiKey).not.toHaveBeenCalled();

    await service.disconnect();

    expect(await service.getAccessToken()).toBeNull();
    expect(await service.isConnected()).toBe(false);
  });

  it('clears the key and site data on sign-out', async () => {
    store.apiKey = TEST_API_KEY;
    const service = await createService();

    await service.disconnect();

    expect(service.getApiKey()).toBeNull();
    expect(store.apiKey).toBeUndefined();
    expect(siteDataService.clearSiteData).toHaveBeenCalled();
  });

  it('emits the current API key to subscribers', async () => {
    store.apiKey = TEST_API_KEY;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: CredentialStore, useValue: store },
        { provide: SiteDataService, useValue: siteDataService },
      ],
    });
    const service = TestBed.inject(AuthService);
    void service.isConnected();

    const apiKey = await firstValueFrom(
      service.apiKey$.pipe(filter((key): key is string => key !== null))
    );

    expect(apiKey).toBe(TEST_API_KEY);
  });

  it('logs and stays signed out when loading fails', async () => {
    store.read.mockRejectedValue(new Error('broken'));
    const errorSpy = vi
      .spyOn(LoggerService.prototype, 'error')
      .mockImplementation(() => {});

    try {
      const service = await createService();

      expect(service.getApiKey()).toBeNull();
      expect(errorSpy).toHaveBeenCalledWith(
        'AuthService: failed to load credentials',
        expect.any(Error)
      );
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('skips localStorage outside the browser', async () => {
    localStorage.setItem(LEGACY_KEY, TEST_API_KEY);

    const service = await createService('server');

    expect(service.getApiKey()).toBeNull();
    expect(localStorage.getItem(LEGACY_KEY)).toBe(TEST_API_KEY);
  });
});
