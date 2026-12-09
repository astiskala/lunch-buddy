import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { OAuthError, OAuthService, createCodeChallenge } from './oauth.service';

const ISSUER = 'https://api-alpha.lunchmoney.dev';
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
  });

  it('defaults to the registered public client on the alpha API', () => {
    delete (globalThis as OAuthGlobals).NG_APP_LUNCHMONEY_OAUTH_CLIENT_ID;
    configure();
    expect(service.apiBase()).toBe(`${ISSUER}/v2`);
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
});
