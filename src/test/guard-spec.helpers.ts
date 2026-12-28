import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthService } from '../app/core/services/auth.service';
import {
  createSpyObj as createSpyObject,
  type SpyObj as SpyObject,
} from './vitest-spy';

interface AuthServiceStub {
  isConnected: () => Promise<boolean>;
}

interface RouterStub {
  parseUrl: (url: string) => ReturnType<Router['parseUrl']>;
}

export type AuthServiceGuardSpy = SpyObject<AuthServiceStub>;
export type RouterGuardSpy = SpyObject<RouterStub>;

export interface GuardTestContext {
  authService: AuthServiceGuardSpy;
  router: RouterGuardSpy;
  runGuard<T>(guard: () => T): T;
}

export const setupGuardTestContext = (): GuardTestContext => {
  const authService = createSpyObject<AuthServiceStub>('AuthService', [
    'isConnected',
  ]);
  const router = createSpyObject<RouterStub>('Router', ['parseUrl']);

  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      { provide: AuthService, useValue: authService },
      { provide: Router, useValue: router },
    ],
  });

  return {
    authService,
    router,
    runGuard<T>(guard: () => T): T {
      return TestBed.runInInjectionContext(guard);
    },
  };
};
