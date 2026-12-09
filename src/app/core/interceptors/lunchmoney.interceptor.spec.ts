import { TestBed } from '@angular/core/testing';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  HttpClient,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { createDeferred } from '../../../test/deferred';
import {
  createSpyObj as createSpyObject,
  type SpyObj as SpyObject,
} from '../../../test/vitest-spy';
import { lunchmoneyInterceptor } from './lunchmoney.interceptor';
import { AuthService } from '../services/auth.service';
import { environment } from '../../../environments/environment';

describe('lunchmoneyInterceptor', () => {
  let httpClient: HttpClient;
  let httpMock: HttpTestingController;
  let authServiceSpy: SpyObject<AuthService>;

  beforeEach(() => {
    authServiceSpy = createSpyObject<AuthService>('AuthService', [
      'getAccessToken',
      'getApiBase',
      'handleUnauthorized',
    ]);
    authServiceSpy.getAccessToken.mockResolvedValue('test-api-key');
    authServiceSpy.getApiBase.mockImplementation(
      () => environment.lunchmoneyApiBase
    );
    authServiceSpy.handleUnauthorized.mockResolvedValue(null);

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([lunchmoneyInterceptor])),
        provideHttpClientTesting(),
        provideZonelessChangeDetection(),
        { provide: AuthService, useValue: authServiceSpy },
      ],
    });

    httpClient = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should add Authorization header for Lunch Money API requests', async () => {
    httpClient.get('https://api.lunchmoney.dev/v2/me').subscribe();

    // Wait for the interceptor to process.
    await new Promise(resolve => setTimeout(resolve, 0));

    const request = httpMock.expectOne('https://api.lunchmoney.dev/v2/me');
    expect(request.request.headers.has('Authorization')).toBe(true);
    expect(request.request.headers.get('Authorization')).toBe(
      'Bearer test-api-key'
    );
    request.flush({});
  });

  it('should not add Authorization header for non-Lunch Money requests', () => {
    httpClient.get('https://example.com/api/data').subscribe();

    const request = httpMock.expectOne('https://example.com/api/data');
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
  });

  it('should not add Authorization header for lookalike hostnames', async () => {
    httpClient.get('https://api.lunchmoney.dev.evil.com/v2/me').subscribe();

    await new Promise(resolve => setTimeout(resolve, 0));

    const request = httpMock.expectOne(
      'https://api.lunchmoney.dev.evil.com/v2/me'
    );
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
  });

  it('should not add Authorization header when lunchmoney appears in query only', async () => {
    httpClient
      .get(
        'https://example.com/api/data?redirect=https://api.lunchmoney.dev/v2'
      )
      .subscribe();

    await new Promise(resolve => setTimeout(resolve, 0));

    const request = httpMock.expectOne(
      'https://example.com/api/data?redirect=https://api.lunchmoney.dev/v2'
    );
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
  });

  it('should omit Authorization when there is no access token', async () => {
    authServiceSpy.getAccessToken.mockResolvedValue(null);

    httpClient.get('https://api.lunchmoney.dev/v2/me').subscribe();

    // Wait for the interceptor to process.
    await new Promise(resolve => setTimeout(resolve, 0));

    const request = httpMock.expectOne('https://api.lunchmoney.dev/v2/me');
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
  });

  it('should wait for the current access token', async () => {
    const token = createDeferred<string>();
    authServiceSpy.getAccessToken.mockReturnValue(token.promise);

    httpClient.get('https://api.lunchmoney.dev/v2/me').subscribe();
    httpMock.expectNone('https://api.lunchmoney.dev/v2/me');

    token.resolve('current-token');
    await token.promise;

    const request = httpMock.expectOne('https://api.lunchmoney.dev/v2/me');
    expect(request.request.headers.get('Authorization')).toBe(
      'Bearer current-token'
    );
    request.flush({});
  });

  it.each(['/v2', 'api/v2'])(
    'authorizes requests under proxy %s',
    async base => {
      const originalBase = environment.lunchmoneyApiBase;
      environment.lunchmoneyApiBase = base;

      try {
        httpClient.get(`${base}/me`).subscribe();

        await new Promise(resolve => setTimeout(resolve, 0));

        const request = httpMock.expectOne(`${base}/me`);
        expect(request.request.headers.has('Authorization')).toBe(true);
        expect(request.request.headers.get('Authorization')).toBe(
          'Bearer test-api-key'
        );
        request.flush({});
      } finally {
        environment.lunchmoneyApiBase = originalBase;
      }
    }
  );

  it('should only authorize the configured proxy on the app origin', () => {
    const originalBase = environment.lunchmoneyApiBase;
    environment.lunchmoneyApiBase = '/v2';

    try {
      const otherOriginUrl = 'https://example.com/v2/me';
      httpClient.get(otherOriginUrl).subscribe();

      const request = httpMock.expectOne(otherOriginUrl);
      expect(authServiceSpy.getAccessToken.mock.calls).toHaveLength(0);
      expect(request.request.headers.has('Authorization')).toBe(false);
      request.flush({});
    } finally {
      environment.lunchmoneyApiBase = originalBase;
    }
  });

  describe('OAuth', () => {
    const apiUrl = (path: string) =>
      `${environment.lunchmoneyApiBase.replace(/\/$/, '')}${path}`;
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));

    it('refreshes once and retries a request rejected with 401', async () => {
      authServiceSpy.handleUnauthorized.mockResolvedValue('fresh-token');
      let body: unknown;
      httpClient.get(apiUrl('/me')).subscribe(value => (body = value));
      await settle();

      httpMock
        .expectOne(apiUrl('/me'))
        .flush({}, { status: 401, statusText: 'Unauthorized' });
      await settle();

      const retry = httpMock.expectOne(apiUrl('/me'));
      expect(retry.request.headers.get('Authorization')).toBe(
        'Bearer fresh-token'
      );
      retry.flush({ id: 1 });

      expect(authServiceSpy.handleUnauthorized.mock.calls).toEqual([
        ['test-api-key'],
      ]);
      expect(body).toEqual({ id: 1 });
    });

    it('surfaces the 401 when no fresh token is available', async () => {
      let status: number | undefined;
      httpClient.get(apiUrl('/me')).subscribe({
        error: (error: unknown) =>
          (status = (error as { status: number }).status),
      });
      await settle();

      httpMock
        .expectOne(apiUrl('/me'))
        .flush({}, { status: 401, statusText: 'Unauthorized' });
      await settle();

      httpMock.expectNone(apiUrl('/me'));
      expect(status).toBe(401);
    });

    it('does not retry a second 401', async () => {
      authServiceSpy.handleUnauthorized.mockResolvedValue('fresh-token');
      let status: number | undefined;
      httpClient.get(apiUrl('/me')).subscribe({
        error: (error: unknown) =>
          (status = (error as { status: number }).status),
      });
      await settle();

      httpMock
        .expectOne(apiUrl('/me'))
        .flush({}, { status: 401, statusText: 'Unauthorized' });
      await settle();
      httpMock
        .expectOne(apiUrl('/me'))
        .flush({}, { status: 401, statusText: 'Unauthorized' });
      await settle();

      expect(authServiceSpy.handleUnauthorized.mock.calls).toHaveLength(1);
      expect(status).toBe(401);
    });

    it('sends requests to the API base of the current credential', async () => {
      authServiceSpy.getApiBase.mockReturnValue(
        'https://api-alpha.lunchmoney.dev/v2'
      );
      httpClient.get(apiUrl('/summary?start_date=2026-12-01')).subscribe();
      await settle();

      const request = httpMock.expectOne(
        'https://api-alpha.lunchmoney.dev/v2/summary?start_date=2026-12-01'
      );
      expect(request.request.headers.get('Authorization')).toBe(
        'Bearer test-api-key'
      );
      request.flush({});
    });

    it('passes other errors through without refreshing', async () => {
      let status: number | undefined;
      httpClient.get(apiUrl('/me')).subscribe({
        error: (error: unknown) =>
          (status = (error as { status: number }).status),
      });
      await settle();

      httpMock
        .expectOne(apiUrl('/me'))
        .flush({}, { status: 500, statusText: 'Server Error' });
      await settle();

      expect(status).toBe(500);
      expect(authServiceSpy.handleUnauthorized.mock.calls).toEqual([]);
    });

    it('leaves requests outside the configured base on their host', async () => {
      authServiceSpy.getApiBase.mockReturnValue(
        'https://api-alpha.lunchmoney.dev/v2'
      );
      httpClient.get('https://api.lunchmoney.app/v2/me').subscribe();
      await settle();

      const request = httpMock.expectOne('https://api.lunchmoney.app/v2/me');
      expect(request.request.headers.get('Authorization')).toBe(
        'Bearer test-api-key'
      );
      request.flush({});
    });
  });

  it('does not authorize unparseable URLs', () => {
    httpClient.get('https://[invalid').subscribe({ error: () => {} });

    const request = httpMock.expectOne('https://[invalid');
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
  });
});
