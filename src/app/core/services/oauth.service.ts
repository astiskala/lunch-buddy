/**
 * @fileoverview OAuth 2.0 authorization code flow with PKCE for Lunch Money,
 * running as a public client (no client secret) entirely in the browser.
 */
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import {
  LunchMoneyOAuthConfig,
  resolveLunchMoneyOAuthConfig,
} from '../../../environments/resolve-oauth-config';

export const OAUTH_CALLBACK_PATH = '/auth/callback';

const PENDING_AUTHORIZATION_KEY = 'lunchbuddy_oauth_pending';
const PENDING_AUTHORIZATION_MAX_AGE_MS = 10 * 60 * 1000;
// A stalled refresh holds the cross-tab lock and blocks every API request.
const OAUTH_REQUEST_TIMEOUT_MS = 30 * 1000;

interface AuthorizationServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint?: string;
}

interface PendingAuthorization {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
}

interface TokenResponse {
  access_token: string;
  token_type?: string;
  // Recommended, not required, by RFC 6749.
  expires_in?: number;
  scope?: string;
  refresh_token?: string;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
}

/**
 * Why an OAuth step failed; `terminal` means the grant cannot be reused.
 */
export class OAuthError extends Error {
  constructor(
    readonly code: string,
    readonly terminal: boolean,
    message: string = code
  ) {
    super(message);
    this.name = 'OAuthError';
  }
}

const base64UrlEncode = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
};

export const createRandomToken = (byteLength = 32): string =>
  base64UrlEncode(crypto.getRandomValues(new Uint8Array(byteLength)));

export const createCodeChallenge = async (
  codeVerifier: string
): Promise<string> => {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier)
  );
  return base64UrlEncode(new Uint8Array(digest));
};

@Injectable({ providedIn: 'root' })
export class OAuthService {
  private readonly http = inject(HttpClient);
  private readonly config: LunchMoneyOAuthConfig =
    resolveLunchMoneyOAuthConfig();
  private metadata: Promise<AuthorizationServerMetadata> | undefined;

  /**
   * API base that accepts this client's access tokens.
   */
  apiBase(): string {
    return this.config.apiBase;
  }

  issuer(): string {
    return this.config.issuer;
  }

  clientId(): string {
    return this.config.clientId;
  }

  /**
   * The token endpoint, or undefined when the server metadata cannot be loaded.
   */
  async tokenEndpoint(): Promise<string | undefined> {
    try {
      const metadata = await this.loadMetadata();
      return metadata.token_endpoint;
    } catch {
      return undefined;
    }
  }

  redirectUri(): string {
    return `${globalThis.location.origin}${OAUTH_CALLBACK_PATH}`;
  }

  /**
   * Builds the authorization URL and remembers the PKCE verifier and state.
   */
  async createAuthorizationUrl(): Promise<string> {
    const metadata = await this.loadMetadata();
    const state = createRandomToken();
    const codeVerifier = createRandomToken(48);
    const redirectUri = this.redirectUri();

    const pending: PendingAuthorization = {
      state,
      codeVerifier,
      redirectUri,
      createdAt: Date.now(),
    };
    sessionStorage.setItem(PENDING_AUTHORIZATION_KEY, JSON.stringify(pending));

    // Scopes are fixed at client registration, so no scope parameter is sent.
    const url = new URL(metadata.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: redirectUri,
      state,
      code_challenge: await createCodeChallenge(codeVerifier),
      code_challenge_method: 'S256',
    }).toString();
    return url.href;
  }

  /**
   * Sends the browser to Lunch Money to sign in.
   */
  async startAuthorization(): Promise<void> {
    globalThis.location.assign(await this.createAuthorizationUrl());
  }

  /**
   * Validates the callback query and exchanges the code for tokens. The
   * pending authorization is consumed whether or not this succeeds.
   */
  async completeAuthorization(query: URLSearchParams): Promise<OAuthTokens> {
    const pending = this.takePendingAuthorization();
    const state = query.get('state');

    if (!pending || !state || state !== pending.state) {
      throw new OAuthError('invalid_state', true);
    }

    const issuer = query.get('iss');
    const metadata = await this.loadMetadata();
    if (issuer !== null && issuer !== metadata.issuer) {
      throw new OAuthError('invalid_issuer', true);
    }

    const error = query.get('error');
    if (error) {
      throw new OAuthError(error, true);
    }

    const code = query.get('code');
    if (!code) {
      throw new OAuthError('missing_code', true);
    }

    return this.requestTokens(metadata.token_endpoint, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirectUri,
      code_verifier: pending.codeVerifier,
      client_id: this.config.clientId,
    });
  }

  /**
   * Exchanges a refresh token. Lunch Money rotates refresh tokens, so callers
   * must persist the returned token and never retry the old one.
   */
  async refresh(refreshToken: string): Promise<OAuthTokens> {
    const metadata = await this.loadMetadata();
    const tokens = await this.requestTokens(metadata.token_endpoint, {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: this.config.clientId,
    });
    return tokens;
  }

  /**
   * Revokes the grant. Revoking a refresh token revokes the whole family.
   */
  async revoke(
    token: string,
    tokenTypeHint: 'refresh_token' | 'access_token'
  ): Promise<void> {
    const metadata = await this.loadMetadata();
    const endpoint =
      metadata.revocation_endpoint ?? `${this.config.issuer}/oauth/revoke`;

    await firstValueFrom(
      this.http
        .post(
          endpoint,
          new URLSearchParams({
            client_id: this.config.clientId,
            token,
            token_type_hint: tokenTypeHint,
          }).toString(),
          {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            responseType: 'text',
          }
        )
        .pipe(timeout(OAUTH_REQUEST_TIMEOUT_MS))
    );
  }

  private async requestTokens(
    endpoint: string,
    body: Record<string, string>
  ): Promise<OAuthTokens> {
    let response: TokenResponse;
    try {
      response = await firstValueFrom(
        this.http
          .post<TokenResponse>(endpoint, new URLSearchParams(body).toString(), {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          })
          .pipe(timeout(OAUTH_REQUEST_TIMEOUT_MS))
      );
    } catch (error: unknown) {
      throw this.toOAuthError(error);
    }

    if (
      !response.access_token ||
      (response.token_type ?? 'bearer').toLowerCase() !== 'bearer'
    ) {
      throw new OAuthError('invalid_token_response', true);
    }

    // NaN would be stored as null and make the connection unreadable, so a
    // token without a lifetime is kept until the API rejects it.
    const expiresIn = Number(response.expires_in);
    return {
      accessToken: response.access_token,
      // Null, unlike undefined, survives the JSON round trip into storage.
      // eslint-disable-next-line unicorn/no-null
      refreshToken: response.refresh_token ?? null,
      expiresAt:
        Number.isFinite(expiresIn) && expiresIn > 0
          ? Date.now() + expiresIn * 1000
          : Number.MAX_SAFE_INTEGER,
    };
  }

  private toOAuthError(error: unknown): OAuthError {
    if (error instanceof HttpErrorResponse) {
      const body = (error.error ?? {}) as { error?: unknown };
      const code = typeof body.error === 'string' ? body.error : undefined;
      if (code) {
        // invalid_grant and invalid_client mean this grant can never succeed.
        const terminal = code === 'invalid_grant' || code === 'invalid_client';
        return new OAuthError(code, terminal);
      }
      return new OAuthError(`http_${String(error.status)}`, false);
    }
    return new OAuthError('network_error', false);
  }

  private takePendingAuthorization(): PendingAuthorization | undefined {
    const raw = sessionStorage.getItem(PENDING_AUTHORIZATION_KEY);
    sessionStorage.removeItem(PENDING_AUTHORIZATION_KEY);
    if (!raw) {
      return undefined;
    }

    try {
      const pending = JSON.parse(raw) as PendingAuthorization;
      return Date.now() - pending.createdAt > PENDING_AUTHORIZATION_MAX_AGE_MS
        ? undefined
        : pending;
    } catch {
      return undefined;
    }
  }

  private loadMetadata(): Promise<AuthorizationServerMetadata> {
    this.metadata ??= this.fetchMetadata();
    return this.metadata;
  }

  private async fetchMetadata(): Promise<AuthorizationServerMetadata> {
    try {
      const metadata = await firstValueFrom(
        this.http
          .get<AuthorizationServerMetadata>(
            `${this.config.issuer}/.well-known/oauth-authorization-server`
          )
          .pipe(timeout(OAUTH_REQUEST_TIMEOUT_MS))
      );
      if (metadata.issuer !== this.config.issuer) {
        throw new OAuthError('invalid_issuer', true);
      }
      return metadata;
    } catch (error: unknown) {
      // Allow a later attempt to fetch the metadata again.
      this.metadata = undefined;
      throw error;
    }
  }
}
