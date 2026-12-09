import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { vi } from 'vitest';
import { AuthService, StoredOAuthConnection } from './auth.service';
import { OAuthError, OAuthService } from './oauth.service';
import { SiteDataService } from './site-data.service';

const STORAGE_KEY = 'lunchbuddy_oauth';
const HOUR_MS = 60 * 60 * 1000;

const storedConnection = (
  overrides: Partial<StoredOAuthConnection> = {}
): StoredOAuthConnection => ({
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: Date.now() + HOUR_MS,
  userId: 1,
  accountId: 2,
  ...overrides,
});

const seedConnection = (overrides: Partial<StoredOAuthConnection> = {}) => {
  const value = JSON.stringify(storedConnection(overrides));
  localStorage.setItem(STORAGE_KEY, value);
};

const readStored = (): StoredOAuthConnection =>
  JSON.parse(
    localStorage.getItem(STORAGE_KEY) ?? 'null'
  ) as StoredOAuthConnection;

describe('AuthService with OAuth', () => {
  let oauthService: {
    apiBase: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    revoke: ReturnType<typeof vi.fn>;
  };
  let siteDataService: { clearSiteData: ReturnType<typeof vi.fn> };

  const createService = (): AuthService => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: OAuthService, useValue: oauthService },
        { provide: SiteDataService, useValue: siteDataService },
      ],
    });
    return TestBed.inject(AuthService);
  };

  beforeEach(() => {
    localStorage.clear();
    oauthService = {
      apiBase: vi.fn().mockReturnValue('https://api-alpha.lunchmoney.dev/v2'),
      refresh: vi.fn(),
      revoke: vi.fn().mockResolvedValue(undefined),
    };
    siteDataService = {
      clearSiteData: vi.fn().mockImplementation(() => {
        localStorage.clear();
        return Promise.resolve();
      }),
    };
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('stores tokens and identity from a completed authorization', async () => {
    localStorage.setItem('lunchbuddy_api_key', 'old-api-key-1234567890');
    const service = createService();

    service.setOAuthTokens({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: Date.now() + HOUR_MS,
    });
    service.setOAuthIdentity(18_328, 18_221);

    expect(service.getAuthMethod()).toBe('oauth');
    expect(service.getApiKey()).toBeNull();
    expect(service.getApiKeySignal()()).toBe('access-1');
    expect(await service.getAccessToken()).toBe('access-1');
    expect(localStorage.getItem('lunchbuddy_api_key')).toBeNull();
    expect(readStored()).toMatchObject({ userId: 18_328, accountId: 18_221 });
  });

  it('restores a stored connection on startup', async () => {
    seedConnection();
    const service = createService();

    expect(await service.isConnected()).toBe(true);
    expect(await service.getAccessToken()).toBe('access-1');
    expect(oauthService.refresh).not.toHaveBeenCalled();
  });

  it('keeps an existing API-key login on its own API base', async () => {
    localStorage.setItem('lunchbuddy_api_key', 'existing-api-key-1234567890');
    const service = createService();

    expect(service.getAuthMethod()).toBe('api-key');
    expect(await service.getAccessToken()).toBe('existing-api-key-1234567890');
    expect(service.getApiBase()).not.toBe(
      'https://api-alpha.lunchmoney.dev/v2'
    );
  });

  it('uses the OAuth API base and a rotation-stable connection ID', () => {
    seedConnection();
    const service = createService();

    expect(service.getApiBase()).toBe('https://api-alpha.lunchmoney.dev/v2');
    expect(service.getConnectionIdSignal()()).toBe('oauth:1:2');
  });

  it('refreshes an expiring token and stores the rotated refresh token', async () => {
    seedConnection({ expiresAt: Date.now() + 1000 });
    oauthService.refresh.mockResolvedValue({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresAt: Date.now() + HOUR_MS,
    });
    const service = createService();

    expect(await service.getAccessToken()).toBe('access-2');
    expect(oauthService.refresh).toHaveBeenCalledWith('refresh-1');
    expect(readStored()).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      userId: 1,
      accountId: 2,
    });
    expect(service.getApiKeySignal()()).toBe('access-2');
  });

  it('shares one refresh between concurrent callers', async () => {
    seedConnection({ expiresAt: Date.now() - 1000 });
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

  it('adopts a token another tab already refreshed', async () => {
    seedConnection();
    const service = createService();
    seedConnection({ accessToken: 'access-2', refreshToken: 'refresh-2' });

    expect(await service.handleUnauthorized('access-1')).toBe('access-2');
    expect(oauthService.refresh).not.toHaveBeenCalled();
  });

  it('signs out when the refresh token is rejected', async () => {
    seedConnection();
    oauthService.refresh.mockRejectedValue(
      new OAuthError('invalid_grant', true)
    );
    const service = createService();

    expect(await service.handleUnauthorized('access-1')).toBeNull();
    expect(await service.isConnected()).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('keeps the connection after a transient refresh failure', async () => {
    seedConnection();
    oauthService.refresh.mockRejectedValue(
      new OAuthError('network_error', false)
    );
    const service = createService();

    expect(await service.handleUnauthorized('access-1')).toBeNull();
    expect(await service.isConnected()).toBe(true);
    expect(readStored().refreshToken).toBe('refresh-1');
  });

  it('does not retry API-key requests after a 401', async () => {
    const service = createService();
    service.setApiKey('api-key-1234567890abcdef');

    expect(
      await service.handleUnauthorized('api-key-1234567890abcdef')
    ).toBeNull();
    expect(oauthService.refresh).not.toHaveBeenCalled();
  });

  it('revokes the refresh token on disconnect', async () => {
    seedConnection();
    const service = createService();

    await service.disconnect();

    expect(oauthService.revoke).toHaveBeenCalledWith(
      'refresh-1',
      'refresh_token'
    );
    expect(await service.isConnected()).toBe(false);
    expect(siteDataService.clearSiteData).toHaveBeenCalled();
  });

  it('still disconnects when revocation fails', async () => {
    seedConnection();
    oauthService.revoke.mockRejectedValue(new Error('offline'));
    const service = createService();

    await service.disconnect();

    expect(await service.isConnected()).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
