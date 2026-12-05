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
    ]);
    authServiceSpy.getAccessToken.mockResolvedValue('test-api-key');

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
});
