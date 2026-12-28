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
import { CredentialStore, StoredOAuthRecord } from './credential-store.service';

// Where earlier versions kept credentials, before they moved to IndexedDB.
const LEGACY_API_KEY_STORAGE_KEY = 'lunchbuddy_api_key';
// Pre-release OAuth builds also copied these tokens to IndexedDB.
const LEGACY_OAUTH_STORAGE_KEY = 'lunchbuddy_oauth';
// Shared with the service worker, which also refreshes tokens.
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
  // When these tokens were issued.
  updatedAt: number;
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly logger = inject(LoggerService);
  private readonly siteDataService = inject(SiteDataService);
  private readonly oauthService = inject(OAuthService);
  private readonly store = inject(CredentialStore);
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
  // Serializes writes to the store so they land in order.
  private writes: Promise<boolean> = Promise.resolve(true);
  // False after a write fails, until one succeeds: the stored copy may then
  // be older than this tab's.
  private storeIsCurrent = true;
  // Settles once the stored credentials have been loaded.
  private loading: Promise<void> | undefined;

  public readonly apiKey$ = toObservable(this.apiKey);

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

  /**
   * Stores tokens from a completed authorization code exchange, replacing any
   * API key. Resolves once they are saved.
   */
  async setOAuthTokens(tokens: OAuthTokens): Promise<void> {
    await this.ready();
    const connection: StoredOAuthConnection = {
      ...tokens,
      userId: null,
      accountId: null,
      updatedAt: Date.now(),
    };
    this.applyOAuthConnection(connection);
    await this.saveConnection(connection);
  }

  /**
   * Binds the OAuth connection to the user and account from `GET /me`.
   */
  async setOAuthIdentity(userId: number, accountId: number): Promise<void> {
    await this.ready();
    if (!this.oauthConnection) {
      return;
    }
    const connection: StoredOAuthConnection = {
      ...this.oauthConnection,
      userId,
      accountId,
      updatedAt: Date.now(),
    };
    this.applyOAuthConnection(connection);
    await this.saveConnection(connection);
  }

  async disconnect(): Promise<void> {
    await this.ready();
    // Sign out before awaiting so a refresh that finishes meanwhile sees it
    // and does not restore the session.
    const local = this.oauthConnection;
    this.clearState();

    // Hold the refresh lock so a rotation in another tab or the service
    // worker finishes first; then revoke its latest refresh token and clear
    // the store before anyone can rotate it again.
    await this.withRefreshLock(async () => {
      const latest = (await this.readStoredConnection()) ?? local;
      await this.queueWrite(() => this.store.clear());
      if (latest) {
        await this.revokeOAuthConnection(latest);
      }
    });
    await this.siteDataService.clearSiteData();
  }

  async isConnected(): Promise<boolean> {
    await this.ready();
    return this.apiKey() !== null;
  }

  /**
   * Returns a usable bearer token, refreshing an expiring OAuth token.
   */
  async getAccessToken(): Promise<string | null> {
    await this.ready();
    const connection = this.oauthConnection;
    if (!connection || this.authMethod() !== 'oauth') {
      return this.apiKey();
    }

    if (this.isFresh(connection)) {
      return connection.accessToken;
    }

    const refreshed = await this.refreshOAuthToken(connection.accessToken);
    if (refreshed) {
      return refreshed;
    }

    // After a transient failure, keep using the current token so requests
    // still reach the OAuth API (or its offline cache) and a 401 retries.
    return this.authMethod() === 'oauth'
      ? (this.oauthConnection?.accessToken ?? null)
      : null;
  }

  /**
   * Called after the API rejects `rejectedToken` with 401. Refreshes once and
   * returns the new token, or null when there is nothing better to retry with.
   */
  async handleUnauthorized(rejectedToken: string): Promise<string | null> {
    await this.ready();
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
    // Another tab or the service worker may have refreshed while this one
    // waited for the lock.
    const current = await this.readLatestConnection();
    if (!current) {
      this.clearOAuthState();
      return null;
    }
    if (current.accessToken !== staleAccessToken && this.isFresh(current)) {
      this.applyOAuthConnection(current);
      return current.accessToken;
    }
    if (!current.refreshToken) {
      return null;
    }

    try {
      const tokens = await this.oauthService.refresh(current.refreshToken);
      const refreshed: StoredOAuthConnection = {
        ...current,
        ...tokens,
        refreshToken: tokens.refreshToken ?? current.refreshToken,
        updatedAt: Date.now(),
      };
      if (this.authMethod() !== 'oauth') {
        // Signed out while the refresh was in flight: do not restore it.
        void this.revokeOAuthConnection(refreshed);
        return null;
      }
      const replaced = await this.grantReplacedDuring(current, refreshed);
      if (replaced !== undefined) {
        return replaced;
      }
      this.applyOAuthConnection(refreshed);
      // Still under the lock, so the service worker sees the rotated token.
      await this.saveConnection(refreshed);
      return tokens.accessToken;
    } catch (error: unknown) {
      if (error instanceof OAuthError && error.terminal) {
        const latest = await this.readLatestConnection();
        if (latest && latest.refreshToken !== current.refreshToken) {
          // Another tab rotated the grant first; keep its tokens.
          this.applyOAuthConnection(latest);
          return latest.accessToken;
        }

        this.logger.warn('AuthService: OAuth grant is no longer valid', {
          code: error.code,
        });
        this.clearOAuthState();
        void this.queueWrite(() => this.store.clear());
        return null;
      }

      this.logger.warn('AuthService: OAuth refresh failed', error);
      return null;
    }
  }

  /**
   * The latest connection across tabs and the service worker, or null when
   * signed out. Falls back to this tab's connection when the store cannot be
   * trusted.
   */
  private async readLatestConnection(): Promise<StoredOAuthConnection | null> {
    const stored = await this.readStoredConnection();
    return stored === undefined ? this.oauthConnection : stored;
  }

  /**
   * The stored connection, null when none is stored, or undefined when the
   * store cannot be read or missed this tab's last write.
   */
  private async readStoredConnection(): Promise<
    StoredOAuthConnection | null | undefined
  > {
    await this.writes;
    const stored = await this.store.read();
    if (!stored.available || !this.storeIsCurrent) {
      return undefined;
    }
    return stored.oauth && this.matchesIssuer(stored.oauth)
      ? fromRecord(stored.oauth)
      : null;
  }

  private matchesIssuer(record: StoredOAuthRecord): boolean {
    const issuer = this.oauthService.issuer();
    if (record.issuer !== undefined) {
      return record.issuer === issuer;
    }

    // Older records only saved the token endpoint.
    const endpoint = record.tokenEndpoint && URL.parse(record.tokenEndpoint);
    return !!endpoint && endpoint.origin === URL.parse(issuer)?.origin;
  }

  /**
   * Saves the connection with what the service worker needs to refresh it.
   * Failures are logged, not thrown.
   */
  private saveConnection(connection: StoredOAuthConnection): Promise<boolean> {
    return this.queueWrite(async () => {
      const tokenEndpoint = await this.oauthService.tokenEndpoint();
      return this.store.writeOAuth({
        ...connection,
        issuer: this.oauthService.issuer(),
        tokenEndpoint,
        clientId: this.oauthService.clientId(),
      });
    });
  }

  private queueWrite(task: () => Promise<boolean>): Promise<boolean> {
    const previous = this.writes;
    this.writes = (async () => {
      await previous;
      let saved = false;
      try {
        saved = await task();
      } catch (error: unknown) {
        this.logger.warn('AuthService: failed to save credentials', error);
      }
      this.storeIsCurrent = saved;
      return saved;
    })();
    return this.writes;
  }

  private isFresh(connection: StoredOAuthConnection): boolean {
    return connection.expiresAt - ACCESS_TOKEN_EXPIRY_SKEW_MS > Date.now();
  }

  /**
   * A write made without the lock (a sign-in, or a clear after a terminal
   * error) may have replaced the grant while `refreshed` was fetched. If so,
   * revokes `refreshed`, adopts what is stored and returns its access token
   * (null when signed out). Returns undefined when the grant is unchanged.
   */
  private async grantReplacedDuring(
    current: StoredOAuthConnection,
    refreshed: StoredOAuthConnection
  ): Promise<string | null | undefined> {
    const stored = await this.readStoredConnection();
    if (stored === undefined || stored?.refreshToken === current.refreshToken) {
      return undefined;
    }
    void this.revokeOAuthConnection(refreshed);
    if (!stored) {
      this.clearOAuthState();
      return null;
    }
    this.applyOAuthConnection(stored);
    return stored.accessToken;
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

  private applyOAuthConnection(connection: StoredOAuthConnection): void {
    this.oauthConnection = connection;
    this.oauthIdentity.set(
      connection.userId === null
        ? null
        : `${String(connection.userId)}:${String(connection.accountId)}`
    );
    this.apiKey.set(connection.accessToken);
    this.authMethod.set('oauth');
  }

  private applyApiKey(apiKey: string): void {
    this.oauthConnection = null;
    this.apiKey.set(apiKey);
    this.authMethod.set('api-key');
  }

  private clearState(): void {
    this.oauthConnection = null;
    this.apiKey.set(null);
    this.authMethod.set(null);
  }

  private clearOAuthState(): void {
    if (this.authMethod() === 'oauth') {
      this.clearState();
    }
  }

  /**
   * Loads the stored credentials on first use. Everything that reads them
   * waits for this, and the route guards call it on the first navigation.
   */
  private ready(): Promise<void> {
    this.loading ??= this.initialize();
    return this.loading;
  }

  private async initialize(): Promise<void> {
    try {
      const stored = await this.store.read();
      if (stored.oauth) {
        if (this.matchesIssuer(stored.oauth)) {
          this.applyOAuthConnection(fromRecord(stored.oauth));
        } else {
          // Recheck the grant in the write transaction in case another tab signed in.
          await this.withRefreshLock(() =>
            this.store.clearOAuthIf(record => !this.matchesIssuer(record))
          );
        }
        this.removeLegacyCredentials();
        return;
      }

      const apiKey = stored.apiKey ?? this.readLegacyApiKey();
      if (apiKey && this.shouldIgnoreApiKey(apiKey)) {
        if (stored.apiKey) {
          await this.queueWrite(() => this.store.clear());
        }
        this.removeLegacyCredentials();
      } else if (apiKey) {
        this.applyApiKey(apiKey);
        await this.migrateApiKey(apiKey, stored.apiKey);
        return;
      }

      const environmentKey = resolveLunchMoneyApiKey();
      if (!environmentKey) {
        return;
      }
      if (this.shouldIgnoreApiKey(environmentKey)) {
        this.logger.warn(
          'AuthService: ignoring mock API key because the API base points to a real Lunch Money host'
        );
      } else {
        this.applyApiKey(environmentKey);
      }
    } catch (error: unknown) {
      this.logger.error('AuthService: failed to load credentials', error);
    }
  }

  /**
   * Moves an API key saved by an earlier version from localStorage to the
   * store. The old copy is removed only once the new one is saved, so a
   * failed move is retried on the next load.
   */
  private async migrateApiKey(
    apiKey: string,
    storedApiKey: string | undefined
  ): Promise<void> {
    if (apiKey !== storedApiKey) {
      const saved = await this.queueWrite(() => this.store.writeApiKey(apiKey));
      if (!saved) {
        return;
      }
      this.logger.info('AuthService: moved API key to IndexedDB');
    }
    this.removeLegacyCredentials();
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

  private readLegacyApiKey(): string | undefined {
    if (!this.isBrowser()) {
      return undefined;
    }
    try {
      return localStorage.getItem(LEGACY_API_KEY_STORAGE_KEY) ?? undefined;
    } catch (error: unknown) {
      this.logger.error('AuthService: failed to read saved API key', error);
      return undefined;
    }
  }

  private removeLegacyCredentials(): void {
    if (!this.isBrowser()) {
      return;
    }
    try {
      localStorage.removeItem(LEGACY_API_KEY_STORAGE_KEY);
      localStorage.removeItem(LEGACY_OAUTH_STORAGE_KEY);
    } catch (error: unknown) {
      this.logger.error('AuthService: failed to remove old credentials', error);
    }
  }

  private isBrowser(): boolean {
    return isPlatformBrowser(this.platformId);
  }
}

const fromRecord = (record: StoredOAuthRecord): StoredOAuthConnection => ({
  accessToken: record.accessToken,
  refreshToken: record.refreshToken,
  expiresAt: record.expiresAt,
  userId: record.userId,
  accountId: record.accountId,
  updatedAt: record.updatedAt,
});
