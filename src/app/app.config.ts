import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  isDevMode,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideServiceWorker } from '@angular/service-worker';

import { routes } from './app.routes';
import { lunchmoneyInterceptor } from './core/interceptors/lunchmoney.interceptor';
import { diagnosticsInterceptor } from './core/interceptors/diagnostics.interceptor';
import { provideDiagnostics } from './core/providers/diagnostics.provider';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(routes),
    provideHttpClient(
      withInterceptors([diagnosticsInterceptor, lunchmoneyInterceptor])
    ),
    // Angular accepts a plain configuration object for its abstract options type.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    provideServiceWorker('custom-service-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerImmediately',
    }),
    provideDiagnostics(),
  ],
};
