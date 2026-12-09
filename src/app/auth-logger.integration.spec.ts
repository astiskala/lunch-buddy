/**
 * @fileoverview Integration tests for AuthService + LoggerService interaction.
 *
 * Integration tests verify service-to-service behaviour within the Angular DI
 * context. Unlike unit tests they do not stub out every collaborator — only
 * boundary dependencies (localStorage, network) are replaced.
 */

import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { AuthService } from './core/services/auth.service';
import { LoggerService } from './core/services/logger.service';
import { BackgroundSyncService } from './core/services/background-sync.service';
import { vi } from 'vitest';

class MockBackgroundSyncService {
  updateApiCredentials = vi.fn().mockResolvedValue(undefined);
}

describe('AuthService + LoggerService (integration)', () => {
  let authService: AuthService;
  let loggerService: LoggerService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: BackgroundSyncService, useClass: MockBackgroundSyncService },
      ],
    });
    authService = TestBed.inject(AuthService);
    loggerService = TestBed.inject(LoggerService);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('resolves both services from the same injector', () => {
    expect(authService).toBeTruthy();
    expect(loggerService).toBeTruthy();
  });

  // jsdom has no IndexedDB, so this covers an earlier version's API key
  // staying in localStorage when it cannot be moved.
  it('keeps a saved API key working when IndexedDB is unavailable', async () => {
    const key = 'integration-test-key-xyz';
    localStorage.setItem('lunchbuddy_api_key', key);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: BackgroundSyncService, useClass: MockBackgroundSyncService },
      ],
    });
    const service = TestBed.inject(AuthService);

    expect(await service.isConnected()).toBe(true);
    expect(service.getApiKey()).toBe(key);
    expect(localStorage.getItem('lunchbuddy_api_key')).toBe(key);

    await service.disconnect();

    expect(service.getApiKey()).toBeNull();
    expect(await service.isConnected()).toBe(false);
    expect(localStorage.getItem('lunchbuddy_api_key')).toBeNull();
  });
});
