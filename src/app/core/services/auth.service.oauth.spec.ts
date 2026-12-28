import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { type Mock, vi } from 'vitest';
import { createDeferred } from '../../../test/deferred';
import { FakeCredentialStore } from '../../../test/fake-credential-store';
import { LoggerService } from './logger.service';
import { AuthService } from './auth.service';
import { OAuthError, OAuthService, type OAuthTokens } from './oauth.service';
import { SiteDataService } from './site-data.service';
import { CredentialStore, StoredOAuthRecord } from './credential-store.service';

const HOUR_MS = 60 * 60 * 1000;
const ISSUER = 'https://api.lunchmoney.app';
const API_BASE = 'https://api.lunchmoney.dev/v2';
const TOKEN_ENDPOINT = `${ISSUER}/oauth/token`;

const oauthRecord = (
  overrides: Partial<StoredOAuthRecord> = {}
): StoredOAuthRecord => ({
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: Date.now() + HOUR_MS,
  userId: 1,
  accountId: 2,
  updatedAt: 1,
  tokenEndpoint: TOKEN_ENDPOINT,
  clientId: 'client-1',
  ...overrides,
});

describe('AuthService with OAuth', () => {
  // A FIFO Web Lock, so tests can hold the refresh lock as another tab or
  // the service worker would.
  const installLocks = () => {
    let tail: Promise<unknown> = Promise.resolve();
    const request = vi.fn((_name: string, task: () => Promise<unknown>) => {
      const previous = tail;
      const run = (async () => {
        await previous;
        return task();
      })();
      tail = (async () => {
        try {
          await run;
        } catch {
          // A failed holder still releases the lock.
        }
      })();
      return run;
    });
    Object.defineProperty(globalThis.navigator, 'locks', {
      value: { request },
      configurable: true,
    });
    return request;
  };
  const removeLocks = () => {
    delete (globalThis.navigator as { locks?: unknown }).locks;
  };

  let oauthService: {
    apiBase: ReturnType<typeof vi.fn>;
    issuer: ReturnType<typeof vi.fn>;
    refresh: Mock<(refreshToken: string) => Promise<OAuthTokens>>;
    revoke: ReturnType<typeof vi.fn>;
    tokenEndpoint: ReturnType<typeof vi.fn>;
    clientId: ReturnType<typeof vi.fn>;
  };
  let store: FakeCredentialStore;
  let siteDataService: { clearSiteData: ReturnType<typeof vi.fn> };

  const createService = (): AuthService => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: OAuthService, useValue: oauthService },
        { provide: SiteDataService, useValue: siteDataService },
        { provide: CredentialStore, useValue: store },
      ],
    });
    return TestBed.inject(AuthService);
  };

  // Resolves once the service has loaded what was stored.
  const createLoadedService = async (): Promise<AuthService> => {
    const service = createService();
    await service.isConnected();
    return service;
  };

  const seed = (overrides: Partial<StoredOAuthRecord> = {}) => {
    store.oauth = oauthRecord(overrides);
  };

  const signIn = async (service: AuthService) => {
    await service.setOAuthTokens({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: Date.now() + HOUR_MS,
    });
  };

  beforeEach(() => {
    localStorage.clear();
    oauthService = {
      apiBase: vi.fn().mockReturnValue(API_BASE),
      issuer: vi.fn().mockReturnValue(ISSUER),
      refresh: vi.fn(),
      revoke: vi.fn().mockResolvedValue(undefined),
      tokenEndpoint: vi.fn().mockResolvedValue(TOKEN_ENDPOINT),
      clientId: vi.fn().mockReturnValue('client-1'),
    };
    store = new FakeCredentialStore();
    siteDataService = {
      clearSiteData: vi.fn().mockImplementation(() => {
        localStorage.clear();
        return Promise.resolve();
      }),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('saves tokens and identity with what the service worker needs', async () => {
    store.apiKey = 'old-api-key-1234567890';
    const service = await createLoadedService();

    await signIn(service);
    await service.setOAuthIdentity(18_328, 18_221);

    expect(service.getAuthMethod()).toBe('oauth');
    expect(service.getApiKey()).toBeNull();
    expect(service.getApiKeySignal()()).toBe('access-1');
    expect(await service.getAccessToken()).toBe('access-1');
    expect(store.apiKey).toBeUndefined();
    expect(store.oauth).toMatchObject({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      userId: 18_328,
      accountId: 18_221,
      issuer: ISSUER,
      tokenEndpoint: TOKEN_ENDPOINT,
      clientId: 'client-1',
    });
  });

  it('restores a stored connection on startup', async () => {
    seed();
    const service = createService();

    expect(await service.isConnected()).toBe(true);
    expect(await service.getAccessToken()).toBe('access-1');
    expect(oauthService.refresh).not.toHaveBeenCalled();
  });

  it.each(['https://api-alpha.lunchmoney.dev/oauth/token', undefined])(
    'requires a new sign-in for a legacy grant with token endpoint %s',
    async tokenEndpoint => {
      seed({ tokenEndpoint });
      const service = createService();

      expect(await service.isConnected()).toBe(false);
      expect(await service.getAccessToken()).toBeNull();
      expect(store.oauth).toBeUndefined();
      expect(oauthService.refresh).not.toHaveBeenCalled();
      expect(oauthService.revoke).not.toHaveBeenCalled();

      await signIn(service);
      expect(await service.isConnected()).toBe(true);
      expect(store.oauth?.issuer).toBe(ISSUER);
    }
  );

  it('waits for stored credentials before answering', async () => {
    seed();
    const read = createDeferred<Awaited<ReturnType<typeof store.read>>>();
    store.read.mockReturnValueOnce(read.promise);
    const service = createService();

    const connected = service.isConnected();
    const token = service.getAccessToken();
    expect(service.getAuthMethod()).toBeNull();

    read.resolve({ available: true, oauth: oauthRecord() });

    expect(await connected).toBe(true);
    expect(await token).toBe('access-1');
  });

  it('removes credentials left in localStorage by earlier builds', async () => {
    seed();
    localStorage.setItem('lunchbuddy_oauth', '{"accessToken":"old"}');
    localStorage.setItem('lunchbuddy_api_key', 'old-api-key-1234567890');

    const service = await createLoadedService();

    expect(service.getAuthMethod()).toBe('oauth');
    expect(localStorage.getItem('lunchbuddy_oauth')).toBeNull();
    expect(localStorage.getItem('lunchbuddy_api_key')).toBeNull();
  });

  it('uses the OAuth API base and a rotation-stable connection ID', async () => {
    seed();
    const service = await createLoadedService();

    expect(service.getApiBase()).toBe(API_BASE);
    expect(service.getConnectionIdSignal()()).toBe('oauth:1:2');
  });

  it('shows a pending identity until GET /me binds it', async () => {
    seed({ userId: null, accountId: null });
    const service = await createLoadedService();

    expect(service.getConnectionIdSignal()()).toBe('oauth:pending');
  });

  it('refreshes an expiring token and saves the rotated refresh token', async () => {
    seed({ expiresAt: Date.now() + 1000 });
    oauthService.refresh.mockResolvedValue({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresAt: Date.now() + HOUR_MS,
    });
    const service = createService();

    expect(await service.getAccessToken()).toBe('access-2');
    expect(oauthService.refresh).toHaveBeenCalledWith('refresh-1');
    expect(store.oauth).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      userId: 1,
      accountId: 2,
    });
    expect(service.getApiKeySignal()()).toBe('access-2');
  });

  it('shares one refresh between concurrent callers', async () => {
    seed({ expiresAt: Date.now() - 1000 });
    oauthService.refresh.mockResolvedValue({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresAt: Date.now() + HOUR_MS,
    });
    const service = createService();

    const tokens = await Promise.all([
      service.getAccessToken(),
      service.getAccessToken(),
      service.handleUnauthorized('access-1'),
    ]);

    expect(tokens).toEqual(['access-2', 'access-2', 'access-2']);
    expect(oauthService.refresh).toHaveBeenCalledTimes(1);
  });

  it('adopts a token another tab or the worker already refreshed', async () => {
    seed();
    const service = await createLoadedService();
    seed({ accessToken: 'access-2', refreshToken: 'refresh-2', updatedAt: 2 });

    expect(await service.handleUnauthorized('access-1')).toBe('access-2');
    expect(oauthService.refresh).not.toHaveBeenCalled();
    expect(service.getApiKeySignal()()).toBe('access-2');
  });

  it('refreshes with the refresh token the worker rotated', async () => {
    seed({ expiresAt: Date.now() - 1000 });
    const service = await createLoadedService();
    seed({
      accessToken: 'access-sw',
      refreshToken: 'refresh-sw',
      expiresAt: Date.now() - 1000,
      updatedAt: 2,
    });
    oauthService.refresh.mockResolvedValue({
      accessToken: 'access-3',
      refreshToken: 'refresh-3',
      expiresAt: Date.now() + HOUR_MS,
    });

    expect(await service.getAccessToken()).toBe('access-3');
    expect(oauthService.refresh).toHaveBeenCalledWith('refresh-sw');
    expect(store.oauth).toMatchObject({
      accessToken: 'access-3',
      refreshToken: 'refresh-3',
    });
  });

  it('signs out when the refresh token is rejected', async () => {
    seed();
    oauthService.refresh.mockRejectedValue(
      new OAuthError('invalid_grant', true)
    );
    const service = createService();

    expect(await service.handleUnauthorized('access-1')).toBeNull();
    expect(await service.isConnected()).toBe(false);
    await vi.waitFor(() => {
      expect(store.oauth).toBeUndefined();
    });
  });

  it('keeps the connection after a transient refresh failure', async () => {
    seed();
    oauthService.refresh.mockRejectedValue(
      new OAuthError('network_error', false)
    );
    const service = createService();

    expect(await service.handleUnauthorized('access-1')).toBeNull();
    expect(await service.isConnected()).toBe(true);
    expect(store.oauth?.refreshToken).toBe('refresh-1');
  });

  it('does not retry API-key requests after a 401', async () => {
    store.apiKey = 'api-key-1234567890abcdef';
    const service = createService();

    expect(
      await service.handleUnauthorized('api-key-1234567890abcdef')
    ).toBeNull();
    expect(oauthService.refresh).not.toHaveBeenCalled();
  });

  describe('disconnect', () => {
    it('revokes the refresh token and clears everything', async () => {
      seed();
      const service = createService();

      await service.disconnect();

      expect(oauthService.revoke).toHaveBeenCalledWith(
        'refresh-1',
        'refresh_token'
      );
      expect(await service.isConnected()).toBe(false);
      expect(store.oauth).toBeUndefined();
      expect(siteDataService.clearSiteData).toHaveBeenCalled();
    });

    it('revokes the grant the worker rotated since startup', async () => {
      seed();
      const service = await createLoadedService();
      seed({ refreshToken: 'refresh-sw', updatedAt: 2 });

      await service.disconnect();

      expect(oauthService.revoke).toHaveBeenCalledWith(
        'refresh-sw',
        'refresh_token'
      );
    });

    it('revokes the access token when there is no refresh token', async () => {
      seed({ refreshToken: null });
      const service = createService();

      await service.disconnect();

      expect(oauthService.revoke).toHaveBeenCalledWith(
        'access-1',
        'access_token'
      );
    });

    it('still signs out when revocation fails', async () => {
      seed();
      oauthService.revoke.mockRejectedValue(new Error('offline'));
      const service = createService();

      await service.disconnect();

      expect(await service.isConnected()).toBe(false);
      expect(store.oauth).toBeUndefined();
    });

    it('revokes from memory when the store cannot be read', async () => {
      seed();
      const service = await createLoadedService();
      store.available = false;

      await service.disconnect();

      expect(oauthService.revoke).toHaveBeenCalledWith(
        'refresh-1',
        'refresh_token'
      );
      expect(await service.isConnected()).toBe(false);
    });

    it('waits for an in-flight worker refresh and revokes its new grant', async () => {
      installLocks();
      try {
        seed();
        const service = await createLoadedService();
        const workerRefresh = createDeferred<undefined>();
        // The service worker holds the lock while it rotates the grant.
        const worker = navigator.locks.request(
          'lunchbuddy_oauth_refresh',
          async () => {
            await workerRefresh.promise;
            seed({ refreshToken: 'refresh-sw', updatedAt: 2 });
          }
        );

        const signingOut = service.disconnect();
        await Promise.resolve();
        expect(oauthService.revoke).not.toHaveBeenCalled();

        workerRefresh.resolve(undefined);
        await worker;
        await signingOut;

        expect(oauthService.revoke).toHaveBeenCalledTimes(1);
        expect(oauthService.revoke).toHaveBeenCalledWith(
          'refresh-sw',
          'refresh_token'
        );
        expect(store.oauth).toBeUndefined();
      } finally {
        removeLocks();
      }
    });
  });

  describe('refresh edge cases', () => {
    const expired = () => ({ expiresAt: Date.now() - 1000 });

    it('ignores an identity when no OAuth connection exists', async () => {
      const service = createService();

      await service.setOAuthIdentity(1, 2);

      expect(service.getAuthMethod()).toBeNull();
      expect(store.writeOAuth).not.toHaveBeenCalled();
    });

    it('keeps sending the current token after a transient refresh failure', async () => {
      seed(expired());
      oauthService.refresh.mockRejectedValue(
        new OAuthError('network_error', false)
      );
      const service = createService();

      expect(await service.getAccessToken()).toBe('access-1');
      expect(service.getAuthMethod()).toBe('oauth');
    });

    it('returns null after a refresh signs the user out', async () => {
      seed(expired());
      oauthService.refresh.mockRejectedValue(
        new OAuthError('invalid_grant', true)
      );
      const service = createService();

      expect(await service.getAccessToken()).toBeNull();
      expect(service.getAuthMethod()).toBeNull();
    });

    it('signs out when another tab already signed out', async () => {
      seed();
      const service = await createLoadedService();
      store.oauth = undefined;

      expect(await service.handleUnauthorized('access-1')).toBeNull();
      expect(oauthService.refresh).not.toHaveBeenCalled();
      expect(service.getAuthMethod()).toBeNull();
      expect(service.getApiKeySignal()()).toBeNull();
    });

    it('cannot refresh a connection without a refresh token', async () => {
      seed({ ...expired(), refreshToken: null });
      const service = createService();

      expect(await service.getAccessToken()).toBe('access-1');
      expect(await service.handleUnauthorized('access-1')).toBeNull();
      expect(oauthService.refresh).not.toHaveBeenCalled();
    });

    it('does not retry with the token the API just rejected', async () => {
      seed();
      oauthService.refresh.mockResolvedValue({
        accessToken: 'access-1',
        refreshToken: 'refresh-2',
        expiresAt: Date.now() + HOUR_MS,
      });
      const service = createService();

      expect(await service.handleUnauthorized('access-1')).toBeNull();
    });

    it('does not restore a session signed out during a refresh', async () => {
      seed(expired());
      const pending = createDeferred<OAuthTokens>();
      oauthService.refresh.mockReturnValue(pending.promise);
      const service = createService();

      const token = service.getAccessToken();
      await vi.waitFor(() => {
        expect(oauthService.refresh).toHaveBeenCalled();
      });
      const disconnected = service.disconnect();
      pending.resolve({
        accessToken: 'access-2',
        refreshToken: 'refresh-2',
        expiresAt: Date.now() + HOUR_MS,
      });
      await disconnected;

      expect(await token).toBeNull();
      expect(service.getAuthMethod()).toBeNull();
      expect(store.oauth).toBeUndefined();
      expect(oauthService.revoke).toHaveBeenCalledWith(
        'refresh-2',
        'refresh_token'
      );
    });

    it('keeps tokens another tab rotated while its refresh was rejected', async () => {
      seed(expired());
      oauthService.refresh.mockImplementation(() => {
        seed({
          accessToken: 'access-other',
          refreshToken: 'refresh-other',
          updatedAt: 5,
        });
        return Promise.reject(new OAuthError('invalid_grant', true));
      });
      const service = createService();

      expect(await service.getAccessToken()).toBe('access-other');
      expect(service.getAuthMethod()).toBe('oauth');
      expect(store.oauth?.refreshToken).toBe('refresh-other');
    });

    it('does not overwrite a grant another tab saved during the refresh', async () => {
      seed(expired());
      oauthService.refresh.mockImplementation(() => {
        // Another tab signed in again while this refresh was in flight.
        seed({
          accessToken: 'access-other',
          refreshToken: 'refresh-other',
          updatedAt: 5,
        });
        return Promise.resolve({
          accessToken: 'access-2',
          refreshToken: 'refresh-2',
          expiresAt: Date.now() + HOUR_MS,
        });
      });
      const service = createService();

      expect(await service.getAccessToken()).toBe('access-other');
      expect(store.oauth?.refreshToken).toBe('refresh-other');
      expect(oauthService.revoke).toHaveBeenCalledWith(
        'refresh-2',
        'refresh_token'
      );
    });

    it('does not restore a grant cleared during the refresh', async () => {
      seed(expired());
      oauthService.refresh.mockImplementation(() => {
        store.oauth = undefined;
        return Promise.resolve({
          accessToken: 'access-2',
          refreshToken: 'refresh-2',
          expiresAt: Date.now() + HOUR_MS,
        });
      });
      const service = createService();

      expect(await service.getAccessToken()).toBeNull();
      expect(service.getAuthMethod()).toBeNull();
      expect(store.oauth).toBeUndefined();
      expect(oauthService.revoke).toHaveBeenCalledWith(
        'refresh-2',
        'refresh_token'
      );
    });

    it('serializes refreshes through the Web Lock when available', async () => {
      const request = vi.fn((_name: string, task: () => Promise<unknown>) =>
        task()
      );
      Object.defineProperty(globalThis.navigator, 'locks', {
        value: { request },
        configurable: true,
      });
      try {
        seed(expired());
        oauthService.refresh.mockResolvedValue({
          accessToken: 'access-2',
          refreshToken: null,
          expiresAt: Date.now() + HOUR_MS,
        });
        const service = createService();

        expect(await service.getAccessToken()).toBe('access-2');
        expect(request).toHaveBeenCalledWith(
          'lunchbuddy_oauth_refresh',
          expect.any(Function)
        );
        // A response without a refresh token keeps the current one.
        expect(store.oauth?.refreshToken).toBe('refresh-1');
      } finally {
        delete (globalThis.navigator as { locks?: unknown }).locks;
      }
    });
  });

  describe('when IndexedDB is unusable', () => {
    it('stays signed in for the session', async () => {
      store.available = false;
      const service = await createLoadedService();

      await signIn(service);

      expect(service.getAuthMethod()).toBe('oauth');
      expect(await service.getAccessToken()).toBe('access-1');
    });

    it('refreshes from memory', async () => {
      store.available = false;
      oauthService.refresh.mockResolvedValue({
        accessToken: 'access-2',
        refreshToken: 'refresh-2',
        expiresAt: Date.now() + HOUR_MS,
      });
      const service = await createLoadedService();
      await service.setOAuthTokens({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: Date.now() - 1000,
      });

      expect(await service.getAccessToken()).toBe('access-2');
      expect(await service.getAccessToken()).toBe('access-2');
      expect(oauthService.refresh).toHaveBeenCalledTimes(1);
    });

    it('does not trust a stored copy that missed the last write', async () => {
      seed();
      const service = await createLoadedService();
      store.failWrites = true;
      await service.setOAuthTokens({
        accessToken: 'access-new',
        refreshToken: 'refresh-new',
        expiresAt: Date.now() - 1000,
      });
      oauthService.refresh.mockResolvedValue({
        accessToken: 'access-3',
        refreshToken: 'refresh-3',
        expiresAt: Date.now() + HOUR_MS,
      });

      expect(await service.getAccessToken()).toBe('access-3');
      expect(oauthService.refresh).toHaveBeenCalledWith('refresh-new');
    });

    it('logs when tokens cannot be saved', async () => {
      store.writeOAuth.mockRejectedValue(new Error('idb down'));
      const service = await createLoadedService();
      const warnSpy = vi
        .spyOn(TestBed.inject(LoggerService), 'warn')
        .mockImplementation(() => {});

      await signIn(service);

      expect(warnSpy).toHaveBeenCalledWith(
        'AuthService: failed to save credentials',
        expect.any(Error)
      );
      expect(service.getAuthMethod()).toBe('oauth');
    });
  });
});
