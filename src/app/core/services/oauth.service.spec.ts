import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { vi } from 'vitest';
import { OAuthError, OAuthService, createCodeChallenge } from './oauth.service';

const ISSUER = 'https://api.lunchmoney.app';
const API_BASE = 'https://api.lunchmoney.dev/v2';
const CLIENT_ID = 'oauth_test-client';
const METADATA = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/oauth/authorize`,
  token_endpoint: `${ISSUER}/oauth/token`,
  revocation_endpoint: `${ISSUER}/oauth/revoke`,
};

const flushMicrotasks = () => new Promise(resolve => setTimeout(resolve, 0));

describe('OAuthService', () => {
  type OAuthGlobals = typeof globalThis & {
    NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID?: string;
    NG_APP_LUNCHMONEY_OAUTH_ISSUER?: string;
    NG_APP_LUNCHMONEY_OAUTH_API_BASE?: string;
  };

  let service: OAuthService;
  let httpMock: HttpTestingController;

  const configure = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    service = TestBed.inject(OAuthService);
    httpMock = TestBed.inject(HttpTestingController);
  };

  const flushMetadata = async () => {
    await flushMicrotasks();
    httpMock
      .expectOne(`${ISSUER}/.well-known/oauth-authorization-server`)
      .flush(METADATA);
    await flushMicrotasks();
  };

  const startAuthorization = async () => {
    const urlPromise = service.createAuthorizationUrl();
    await flushMetadata();
    return new URL(await urlPromise);
  };

  beforeEach(() => {
    sessionStorage.clear();
    (globalThis as OAuthGlobals).NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID = CLIENT_ID;
    configure();
  });

  afterEach(() => {
    httpMock.verify();
    sessionStorage.clear();
    delete (globalThis as OAuthGlobals).NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID;
    delete (globalThis as OAuthGlobals).NG_APP_LUNCHMONEY_OAUTH_ISSUER;
    delete (globalThis as OAuthGlobals).NG_APP_LUNCHMONEY_OAUTH_API_BASE;
  });

  it('defaults to the registered client and separate production endpoints', () => {
    delete (globalThis as OAuthGlobals).NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID;
    configure();
    expect(service.clientId()).toBe(
      'oauth_68b7a290-678e-474b-8877-dfa0b476894a'
    );
    expect(service.issuer()).toBe(ISSUER);
    expect(service.apiBase()).toBe(API_BASE);
  });

  it('overrides the issuer independently of the API base', () => {
    const previewIssuer = 'https://api-alpha.lunchmoney.dev';
    (globalThis as OAuthGlobals).NG_APP_LUNCHMONEY_OAUTH_ISSUER =
      `${previewIssuer}/`;
    configure();
    expect(service.issuer()).toBe(previewIssuer);
    expect(service.apiBase()).toBe(API_BASE);
  });

  it('overrides the API base independently of the issuer', () => {
    const previewApiBase = 'https://api-alpha.lunchmoney.dev/v2';
    (globalThis as OAuthGlobals).NG_APP_LUNCHMONEY_OAUTH_API_BASE =
      `${previewApiBase}/`;
    configure();
    expect(service.issuer()).toBe(ISSUER);
    expect(service.apiBase()).toBe(previewApiBase);
  });

  it('builds an S256 PKCE authorization URL without a scope', async () => {
    const url = await startAuthorization();
    const params = url.searchParams;

    expect(`${url.origin}${url.pathname}`).toBe(
      METADATA.authorization_endpoint
    );
    expect(params.get('response_type')).toBe('code');
    expect(params.get('client_id')).toBe(CLIENT_ID);
    expect(params.get('redirect_uri')).toBe(
      `${globalThis.location.origin}/auth/callback`
    );
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('state')).toMatch(/^[\w-]{40,}$/);
    expect(params.has('scope')).toBe(false);

    const pending = JSON.parse(
      sessionStorage.getItem('lunchbuddy_oauth_pending') ?? '{}'
    ) as { codeVerifier: string; state: string };
    expect(pending.state).toBe(params.get('state'));
    expect(params.get('code_challenge')).toBe(
      await createCodeChallenge(pending.codeVerifier)
    );
  });

  it('computes the RFC 7636 S256 challenge', async () => {
    expect(
      await createCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')
    ).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('exchanges the code with the stored verifier', async () => {
    const url = await startAuthorization();
    const pending = JSON.parse(
      sessionStorage.getItem('lunchbuddy_oauth_pending') ?? '{}'
    ) as { codeVerifier: string };

    const tokensPromise = service.completeAuthorization(
      new URLSearchParams({
        code: 'auth-code',
        state: url.searchParams.get('state') ?? '',
        iss: ISSUER,
      })
    );
    await flushMicrotasks();

    const request = httpMock.expectOne(METADATA.token_endpoint);
    const body = new URLSearchParams(request.request.body as string);
    expect(request.request.headers.get('Content-Type')).toBe(
      'application/x-www-form-urlencoded'
    );
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      code: 'auth-code',
      redirect_uri: `${globalThis.location.origin}/auth/callback`,
      code_verifier: pending.codeVerifier,
      client_id: CLIENT_ID,
    });
    request.flush({
      access_token: 'access-1',
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: 'refresh-1',
    });

    const tokens = await tokensPromise;
    expect(tokens.accessToken).toBe('access-1');
    expect(tokens.refreshToken).toBe('refresh-1');
    expect(tokens.expiresAt).toBeGreaterThan(Date.now() + 3_500_000);
    expect(sessionStorage.getItem('lunchbuddy_oauth_pending')).toBeNull();
  });

  it('rejects a callback whose state does not match', async () => {
    await startAuthorization();

    await expect(
      service.completeAuthorization(
        new URLSearchParams({ code: 'auth-code', state: 'forged' })
      )
    ).rejects.toMatchObject({ code: 'invalid_state' });
  });

  it('rejects a replayed callback', async () => {
    const url = await startAuthorization();
    const query = new URLSearchParams({
      error: 'access_denied',
      state: url.searchParams.get('state') ?? '',
    });

    await expect(service.completeAuthorization(query)).rejects.toMatchObject({
      code: 'access_denied',
    });
    await expect(service.completeAuthorization(query)).rejects.toMatchObject({
      code: 'invalid_state',
    });
  });

  it('rejects a callback from a different issuer', async () => {
    const url = await startAuthorization();

    const query = new URLSearchParams({
      code: 'auth-code',
      state: url.searchParams.get('state') ?? '',
      iss: 'https://evil.example',
    });
    await expect(service.completeAuthorization(query)).rejects.toMatchObject({
      code: 'invalid_issuer',
    });
  });

  it('treats invalid_grant on refresh as terminal', async () => {
    const refreshPromise = service.refresh('refresh-1');
    await flushMetadata();

    httpMock
      .expectOne(METADATA.token_endpoint)
      .flush(
        { error: 'invalid_grant' },
        { status: 400, statusText: 'Bad Request' }
      );

    await expect(refreshPromise).rejects.toBeInstanceOf(OAuthError);
    await expect(refreshPromise).rejects.toMatchObject({
      code: 'invalid_grant',
      terminal: true,
    });
  });

  it('treats server errors on refresh as retryable', async () => {
    const refreshPromise = service.refresh('refresh-1');
    await flushMetadata();

    httpMock
      .expectOne(METADATA.token_endpoint)
      .flush('', { status: 503, statusText: 'Unavailable' });

    await expect(refreshPromise).rejects.toMatchObject({
      code: 'http_503',
      terminal: false,
    });
  });

  it('revokes with the client ID and token type hint', async () => {
    const revokePromise = service.revoke('refresh-1', 'refresh_token');
    await flushMetadata();

    const request = httpMock.expectOne(METADATA.revocation_endpoint);
    expect(
      Object.fromEntries(new URLSearchParams(request.request.body as string))
    ).toEqual({
      client_id: CLIENT_ID,
      token: 'refresh-1',
      token_type_hint: 'refresh_token',
    });
    request.flush('');
    await revokePromise;
  });

  describe('token responses', () => {
    const refreshWith = async (
      body: unknown,
      init?: { status: number; statusText: string }
    ) => {
      const refreshPromise = service.refresh('refresh-1');
      void Promise.allSettled([refreshPromise]);
      await flushMetadata();
      httpMock.expectOne(METADATA.token_endpoint).flush(body as object, init);
      return refreshPromise;
    };

    it('keeps a token without a lifetime until the API rejects it', async () => {
      const tokens = await refreshWith({ access_token: 'access-2' });

      expect(tokens).toEqual({
        accessToken: 'access-2',
        refreshToken: null,
        expiresAt: Number.MAX_SAFE_INTEGER,
      });
    });

    it('ignores a nonsensical lifetime', async () => {
      const tokens = await refreshWith({
        access_token: 'access-2',
        token_type: 'Bearer',
        expires_in: -5,
      });

      expect(tokens.expiresAt).toBe(Number.MAX_SAFE_INTEGER);
    });

    it.each([
      [{ token_type: 'Bearer' }],
      [{ access_token: 'access-2', token_type: 'mac' }],
    ])('rejects an unusable token response %j', async body => {
      await expect(refreshWith(body)).rejects.toMatchObject({
        code: 'invalid_token_response',
        terminal: true,
      });
    });

    it.each([
      ['invalid_client', true],
      ['invalid_request', false],
    ])('treats %s as terminal: %s', async (code, terminal) => {
      await expect(
        refreshWith({ error: code }, { status: 400, statusText: 'Bad Request' })
      ).rejects.toMatchObject({ code, terminal });
    });

    it('treats a network failure as retryable', async () => {
      const refreshPromise = service.refresh('refresh-1');
      void Promise.allSettled([refreshPromise]);
      await flushMetadata();
      httpMock
        .expectOne(METADATA.token_endpoint)
        .error(new ProgressEvent('error'));

      await expect(refreshPromise).rejects.toMatchObject({
        code: 'http_0',
        terminal: false,
      });
    });

    it('treats a timeout as a retryable network error', async () => {
      vi.useFakeTimers();
      try {
        const refreshPromise = service.refresh('refresh-1');
        void Promise.allSettled([refreshPromise]);
        await vi.advanceTimersByTimeAsync(0);
        httpMock
          .expectOne(`${ISSUER}/.well-known/oauth-authorization-server`)
          .flush(METADATA);
        await vi.advanceTimersByTimeAsync(0);
        const request = httpMock.expectOne(METADATA.token_endpoint);

        await vi.advanceTimersByTimeAsync(30_000);

        await expect(refreshPromise).rejects.toMatchObject({
          code: 'network_error',
          terminal: false,
        });
        expect(request.cancelled).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('callbacks', () => {
    const stateOf = (url: URL) => url.searchParams.get('state') ?? '';
    const callbackParameters = (values: Record<string, string>) =>
      new URLSearchParams(values);

    it('rejects a callback without a code', async () => {
      const url = await startAuthorization();

      const parameters = callbackParameters({ state: stateOf(url) });

      await expect(
        service.completeAuthorization(parameters)
      ).rejects.toMatchObject({ code: 'missing_code' });
    });

    it('rejects a callback after the sign-in has expired', async () => {
      const url = await startAuthorization();
      const pending = JSON.parse(
        sessionStorage.getItem('lunchbuddy_oauth_pending') ?? '{}'
      ) as { createdAt: number };
      pending.createdAt -= 11 * 60 * 1000;
      sessionStorage.setItem(
        'lunchbuddy_oauth_pending',
        JSON.stringify(pending)
      );

      const parameters = callbackParameters({ code: 'c', state: stateOf(url) });

      await expect(
        service.completeAuthorization(parameters)
      ).rejects.toMatchObject({ code: 'invalid_state' });
    });

    it('rejects a callback with corrupt sign-in state', async () => {
      sessionStorage.setItem('lunchbuddy_oauth_pending', '{oops');

      await expect(
        service.completeAuthorization(
          new URLSearchParams({ code: 'c', state: 's' })
        )
      ).rejects.toMatchObject({ code: 'invalid_state' });
      expect(sessionStorage.getItem('lunchbuddy_oauth_pending')).toBeNull();
    });

    it('accepts a callback that names the expected issuer', async () => {
      const url = await startAuthorization();
      const tokensPromise = service.completeAuthorization(
        new URLSearchParams({ code: 'c', state: stateOf(url), iss: ISSUER })
      );
      await flushMicrotasks();

      httpMock
        .expectOne(METADATA.token_endpoint)
        .flush({ access_token: 'access-1', token_type: 'bearer' });

      const tokens = await tokensPromise;
      expect(tokens.accessToken).toBe('access-1');
    });
  });

  describe('server metadata', () => {
    it('exposes the client ID and token endpoint', async () => {
      expect(service.clientId()).toBe(CLIENT_ID);

      const endpoint = service.tokenEndpoint();
      await flushMetadata();

      expect(await endpoint).toBe(METADATA.token_endpoint);
    });

    it('rejects metadata for another issuer and fetches it again later', async () => {
      const endpoint = service.tokenEndpoint();
      await flushMicrotasks();
      httpMock
        .expectOne(`${ISSUER}/.well-known/oauth-authorization-server`)
        .flush({ ...METADATA, issuer: 'https://evil.example' });

      expect(await endpoint).toBeUndefined();

      const retry = service.tokenEndpoint();
      await flushMetadata();
      expect(await retry).toBe(METADATA.token_endpoint);
    });

    it('revokes at the default endpoint when none is advertised', async () => {
      const revokePromise = service.revoke('access-1', 'access_token');
      await flushMicrotasks();
      httpMock
        .expectOne(`${ISSUER}/.well-known/oauth-authorization-server`)
        .flush({ ...METADATA, revocation_endpoint: undefined });
      await flushMicrotasks();

      const request = httpMock.expectOne(`${ISSUER}/oauth/revoke`);
      expect(request.request.method).toBe('POST');
      request.flush('');
      await revokePromise;
    });
  });

  it('sends the browser to the authorization endpoint', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', {
      origin: 'https://app.example',
      assign,
    });
    try {
      const started = service.startAuthorization();
      await flushMetadata();
      await started;

      const url = new URL(assign.mock.calls[0]?.[0] as string);
      expect(url.origin + url.pathname).toBe(METADATA.authorization_endpoint);
      expect(url.searchParams.get('redirect_uri')).toBe(
        'https://app.example/auth/callback'
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
