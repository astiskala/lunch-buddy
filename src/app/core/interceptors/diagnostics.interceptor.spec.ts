import { requireValue } from '../../../test/require-value';
import { TestBed } from '@angular/core/testing';
import {
  HttpClient,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { vi } from 'vitest';
import { diagnosticsInterceptor } from './diagnostics.interceptor';
import { DiagnosticsService } from '../services/diagnostics.service';

describe('diagnosticsInterceptor', () => {
  let httpClient: HttpClient;
  let httpMock: HttpTestingController;
  const diagnosticsSpy = {
    isEnabled: vi.fn<() => boolean>(),
    log: vi.fn(),
  };

  beforeEach(() => {
    diagnosticsSpy.isEnabled.mockReturnValue(true);
    diagnosticsSpy.log.mockReset();

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([diagnosticsInterceptor])),
        provideHttpClientTesting(),
        provideZonelessChangeDetection(),
        { provide: DiagnosticsService, useValue: diagnosticsSpy },
      ],
    });

    httpClient = TestBed.inject(HttpClient);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('logs metadata only for successful requests', () => {
    const requestBody = { amount: 42, notes: 'should-not-be-logged' };

    httpClient
      .post('/v2/transactions', requestBody, {
        params: { category: 'Dining' },
      })
      .subscribe();

    const request = httpMock.expectOne('/v2/transactions?category=Dining');
    request.flush({ id: 1, description: 'response-body' });

    expect(diagnosticsSpy.log).toHaveBeenCalledTimes(1);
    const latestCall = requireValue(diagnosticsSpy.log.mock.calls[0]);
    expect(latestCall[0]).toBe('info');
    expect(latestCall[1]).toBe('network');

    const details = latestCall[3] as {
      request: { paramKeys: string[]; hasBody: boolean };
      response: { hasBody: boolean };
    };

    expect(details.request.paramKeys).toEqual(['category']);
    expect(details.request.hasBody).toBe(true);
    expect(details.response.hasBody).toBe(true);
  });

  it('skips diagnostics endpoints', () => {
    httpClient
      .post('/api/diagnostics/event', { supportCode: 'ABC' })
      .subscribe();

    const request = httpMock.expectOne('/api/diagnostics/event');
    request.flush({ accepted: 1 });

    expect(diagnosticsSpy.log).not.toHaveBeenCalled();
  });

  it('logs failed requests with their status and no body', () => {
    httpClient.get('/v2/me').subscribe({ error: () => {} });

    httpMock
      .expectOne('/v2/me')
      .flush({ message: 'secret' }, { status: 404, statusText: 'Not Found' });

    const [level, category, message, details, error] = requireValue(
      diagnosticsSpy.log.mock.calls[0]
    ) as [string, string, string, Record<string, unknown>, unknown];
    expect(level).toBe('error');
    expect(category).toBe('network');
    expect(message).toBe('Request failed: GET /v2/me');
    expect(details).toMatchObject({ status: 404, response: { hasBody: true } });
    expect(JSON.stringify(details)).not.toContain('secret');
    expect(error).toBeDefined();
  });

  it('logs network failures with status 0', () => {
    httpClient.get('/v2/me').subscribe({ error: () => {} });

    httpMock.expectOne('/v2/me').error(new ProgressEvent('error'));

    const details = requireValue(diagnosticsSpy.log.mock.calls[0])[3] as {
      status: number;
      response: { hasBody: boolean };
    };
    expect(details.status).toBe(0);
  });

  it('does nothing while diagnostics are off', () => {
    diagnosticsSpy.isEnabled.mockReturnValue(false);
    httpClient.get('/v2/me').subscribe();

    httpMock.expectOne('/v2/me').flush({});

    expect(diagnosticsSpy.log).not.toHaveBeenCalled();
  });
});
