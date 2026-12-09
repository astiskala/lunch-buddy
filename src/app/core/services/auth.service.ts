import {
  Injectable,
  PLATFORM_ID,
  Signal,
  computed,
  inject,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { toObservable } from '@angular/core/rxjs-interop';
import { LoggerService } from './logger.service';
import { SiteDataService } from './site-data.service';
import { resolveLunchMoneyApiKey } from '../../../environments/resolve-api-key';
import { resolveLunchMoneyApiBase } from '../../../environments/resolve-api-base';
import { OAuthError, OAuthService, OAuthTokens } from './oauth.service';

const API_KEY_STORAGE_KEY = 'lunchbuddy_api_key';
const OAUTH_STORAGE_KEY = 'lunchbuddy_oauth';
const OAUTH_REFRESH_LOCK = 'lunchbuddy_oauth_refresh';
// Refresh slightly early so requests in flight do not race expiry.
const ACCESS_TOKEN_EXPIRY_SKEW_MS = 60 * 1000;
const MOCK_API_KEY_PREFIX = 'mock-api-key';
const MOCK_API_HOST = 'alpha.lunchmoney.dev';
const LOCAL_API_HOSTS = ['localhost', '127.0.0.1'];

export type AuthMethod = 'api-key' | 'oauth';

/**
 * OAuth tokens plus the Lunch Money identity they were issued for.
 */
export interface StoredOAuthConnection extends OAuthTokens {
  userId: number | null;
  accountId: number | null;
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly logger = inject(LoggerService);
  private readonly siteDataService = inject(SiteDataService);
  private readonly oauthService = inject(OAuthService);
  private readonly apiBase = resolveLunchMoneyApiBase();
  // The bearer credential: an API key or the current OAuth access token.
  private readonly apiKey = signal<string | null>(null);
  private readonly authMethod = signal<AuthMethod | null>(null);
  private readonly oauthIdentity = signal<string | null>(null);
  // Stable across OAuth token rotation; changes only when the user does.
  private readonly connectionId = computed(() => {
    const method = this.authMethod();
    if (method === 'oauth') {
      return `oauth:${this.oauthIdentity() ?? 'pending'}`;
    }
    return method === 'api-key' ? `api-key:${this.apiKey() ?? ''}` : null;
  });
  private oauthConnection: StoredOAuthConnection | null = null;
  private inFlightRefresh: Promise<string | null> | null = null;

  public readonly apiKey$ = toObservable(this.apiKey);

  constructor() {
    this.initialize();
  }

  /**
   * Returns the stored API key, or null when connected with OAuth.
   */
  getApiKey(): string | null {
    return this.authMethod() === 'oauth' ? null : this.apiKey();
  }

  getAuthMethod(): AuthMethod | null {
    return this.authMethod();
  }

  /**
   * Returns the API base for the current credential. OAuth tokens are issued
   * for a specific API host, which may differ from the one API keys use.
   */
  getApiBase(): string {
    return this.authMethod() === 'oauth'
      ? this.oauthService.apiBase()
      : this.apiBase;
  }

  getApiKeySignal(): Signal<string | null> {
    return this.apiKey.asReadonly();
  }

  getConnectionIdSignal(): Signal<string | null> {
    return this.connectionId;
  }

  setApiKey(key: string): void {
    this.clearOAuthConnection();
    this.storeApiKey(key);
    this.apiKey.set(key);
    this.authMethod.set('api-key');
  }

  /**
   * Stores tokens from a completed authorization code exchange.
   */
  setOAuthTokens(tokens: OAuthTokens): void {
    this.removeApiKey();
    this.applyOAuthConnection({ ...tokens, userId: null, accountId: null });
  }

  /**
   * Binds the OAuth connection to the user and account from `GET /me`.
   */
  setOAuthIdentity(userId: number, accountId: number): void {
    if (!this.oauthConnection) {
      return;
    }
    this.applyOAuthConnection({ ...this.oauthConnection, userId, accountId });
  }

  async disconnect(): Promise<void> {
    const connection = this.oauthConnection;
    this.removeApiKey();
    this.clearOAuthConnection();
    this.apiKey.set(null);
    this.authMethod.set(null);

    if (connection) {
      await this.revokeOAuthConnection(connection);
    }
    await this.siteDataService.clearSiteData();
  }

  isConnected(): Promise<boolean> {
    return Promise.resolve(this.apiKey() !== null);
  }

  /**
   * Returns a usable bearer token, refreshing an expiring OAuth token.
   */
  async getAccessToken(): Promise<string | null> {
    const connection = this.oauthConnection;
    if (!connection || this.authMethod() !== 'oauth') {
      return this.apiKey();
    }

    if (connection.expiresAt - ACCESS_TOKEN_EXPIRY_SKEW_MS > Date.now()) {
      return connection.accessToken;
    }

    return this.refreshOAuthToken(connection.accessToken);
  }

  /**
   * Called after the API rejects `rejectedToken` with 401. Refreshes once and
   * returns the new token, or null when there is nothing better to retry with.
   */
  async handleUnauthorized(rejectedToken: string): Promise<string | null> {
    if (this.authMethod() !== 'oauth' || !this.oauthConnection) {
      return null;
    }

    const token = await this.refreshOAuthToken(rejectedToken);
    return token && token !== rejectedToken ? token : null;
  }

  private refreshOAuthToken(staleAccessToken: string): Promise<string | null> {
    this.inFlightRefresh ??= this.runRefresh(staleAccessToken);
    return this.inFlightRefresh;
  }

  private async runRefresh(staleAccessToken: string): Promise<string | null> {
    try {
      return await this.withRefreshLock(() =>
        this.refreshUnderLock(staleAccessToken)
      );
    } finally {
      this.inFlightRefresh = null;
    }
  }

  private async refreshUnderLock(
    staleAccessToken: string
  ): Promise<string | null> {
    // Another tab may have refreshed while this one waited for the lock.
    const current = this.readStoredOAuthConnection();
    if (!current) {
      this.clearOAuthState();
      return null;
    }
    if (current.accessToken !== staleAccessToken) {
      this.applyOAuthConnection(current, false);
      return current.accessToken;
    }
    if (!current.refreshToken) {
      return null;
    }

    try {
      const tokens = await this.oauthService.refresh(current.refreshToken);
      this.applyOAuthConnection({
        ...current,
        ...tokens,
        refreshToken: tokens.refreshToken ?? current.refreshToken,
      });
      return tokens.accessToken;
    } catch (error: unknown) {
      if (error instanceof OAuthError && error.terminal) {
        this.logger.warn('AuthService: OAuth grant is no longer valid', {
          code: error.code,
        });
        this.clearOAuthConnection();
        this.clearOAuthState();
        return null;
      }

      this.logger.warn('AuthService: OAuth refresh failed', error);
      return null;
    }
  }

  private async withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    return locks ? locks.request(OAUTH_REFRESH_LOCK, task) : task();
  }

  private async revokeOAuthConnection(
    connection: StoredOAuthConnection
  ): Promise<void> {
    try {
      await (connection.refreshToken
        ? this.oauthService.revoke(connection.refreshToken, 'refresh_token')
        : this.oauthService.revoke(connection.accessToken, 'access_token'));
    } catch (error: unknown) {
      this.logger.warn('AuthService: failed to revoke OAuth grant', error);
    }
  }

  private applyOAuthConnection(
    connection: StoredOAuthConnection,
    persist = true
  ): void {
    if (persist) {
      this.writeStorage(OAUTH_STORAGE_KEY, JSON.stringify(connection));
    }
    this.oauthConnection = connection;
    this.oauthIdentity.set(
      connection.userId === null
        ? null
        : `${String(connection.userId)}:${String(connection.accountId)}`
    );
    this.apiKey.set(connection.accessToken);
    this.authMethod.set('oauth');
  }

  private clearOAuthConnection(): void {
    this.oauthConnection = null;
    this.removeStorage(OAUTH_STORAGE_KEY);
  }

  private clearOAuthState(): void {
    if (this.authMethod() !== 'oauth') {
      return;
    }

    this.oauthConnection = null;
    this.apiKey.set(null);
    this.authMethod.set(null);
  }

  private readStoredOAuthConnection(): StoredOAuthConnection | null {
    const raw = this.readStorage(OAUTH_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<StoredOAuthConnection>;
      if (
        typeof parsed.accessToken !== 'string' ||
        typeof parsed.expiresAt !== 'number'
      ) {
        return null;
      }
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken ?? null,
        expiresAt: parsed.expiresAt,
        userId: parsed.userId ?? null,
        accountId: parsed.accountId ?? null,
      };
    } catch {
      return null;
    }
  }

  private initialize(): void {
    try {
      const oauthConnection = this.readStoredOAuthConnection();
      if (oauthConnection) {
        this.applyOAuthConnection(oauthConnection, false);
        return;
      }

      const stored = this.readStoredApiKey();
      if (stored) {
        if (this.shouldIgnoreApiKey(stored)) {
          this.removeApiKey();
        } else {
          this.apiKey.set(stored);
          this.authMethod.set('api-key');
          return;
        }
      }

      const environmentKey = resolveLunchMoneyApiKey();
      if (environmentKey) {
        if (this.shouldIgnoreApiKey(environmentKey)) {
          this.logger.warn(
            'AuthService: ignoring mock API key because the API base points to a real Lunch Money host'
          );
        } else {
          this.storeApiKey(environmentKey);
          this.apiKey.set(environmentKey);
          this.authMethod.set('api-key');
          return;
        }
      }

      this.apiKey.set(null);
    } catch (error) {
      this.logger.error('AuthService: failed to load stored API key', error);
      this.apiKey.set(null);
    }
  }

  private shouldIgnoreApiKey(key: string): boolean {
    return this.isMockApiKey(key) && !this.isMockApiBase();
  }

  private isMockApiKey(key: string): boolean {
    return key.trimStart().startsWith(MOCK_API_KEY_PREFIX);
  }

  private isMockApiBase(): boolean {
    return (
      this.apiBase.includes(MOCK_API_HOST) ||
      this.apiBase.startsWith('/') ||
      LOCAL_API_HOSTS.some(host => this.apiBase.includes(host))
    );
  }

  private storeApiKey(value: string): void {
    this.writeStorage(API_KEY_STORAGE_KEY, value);
  }

  private removeApiKey(): void {
    this.removeStorage(API_KEY_STORAGE_KEY);
  }

  private readStoredApiKey(): string | null {
    return this.readStorage(API_KEY_STORAGE_KEY);
  }

  private writeStorage(key: string, value: string): void {
    if (!this.canUseLocalStorage()) {
      return;
    }

    try {
      localStorage.setItem(key, value);
    } catch (error) {
      this.logger.error('AuthService: failed to persist credentials', error);
    }
  }

  private removeStorage(key: string): void {
    if (!this.canUseLocalStorage()) {
      return;
    }

    try {
      localStorage.removeItem(key);
    } catch (error) {
      this.logger.error('AuthService: failed to clear credentials', error);
    }
  }

  private readStorage(key: string): string | null {
    if (!this.canUseLocalStorage()) {
      return null;
    }

    try {
      return localStorage.getItem(key);
    } catch (error) {
      this.logger.error('AuthService: failed to read credentials', error);
      return null;
    }
  }

  private canUseLocalStorage(): boolean {
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }

    try {
      const testKey = '__auth_service_storage_test__';
      localStorage.setItem(testKey, '1');
      localStorage.removeItem(testKey);
      return true;
    } catch {
      return false;
    }
  }
}
