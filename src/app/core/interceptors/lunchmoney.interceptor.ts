import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { from, switchMap } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { environment } from '../../../environments/environment';

const LUNCH_MONEY_API_ORIGINS = new Set([
  'https://api.lunchmoney.dev',
  'https://api.lunchmoney.app',
  'https://dev.lunchmoney.app',
]);

function isLunchMoneyRequest(url: string): boolean {
  try {
    const documentBase = document.baseURI;
    const requestUrl = new URL(url, documentBase);
    if (
      LUNCH_MONEY_API_ORIGINS.has(requestUrl.origin) &&
      requestUrl.pathname.startsWith('/v2/')
    ) {
      return true;
    }

    const apiBase = environment.lunchmoneyApiBase;
    if (!apiBase) {
      return false;
    }

    const baseUrl = new URL(apiBase, documentBase);
    let basePath = baseUrl.pathname;
    while (basePath.endsWith('/')) {
      basePath = basePath.slice(0, -1);
    }
    return (
      requestUrl.origin === baseUrl.origin &&
      (requestUrl.pathname === basePath ||
        requestUrl.pathname.startsWith(`${basePath}/`))
    );
  } catch {
    return false;
  }
}

export const lunchmoneyInterceptor: HttpInterceptorFn = (request, next) => {
  if (!isLunchMoneyRequest(request.url)) {
    return next(request);
  }

  const authService = inject(AuthService);
  return from(authService.getAccessToken()).pipe(
    switchMap(token => {
      if (!token) {
        return next(request);
      }

      return next(
        request.clone({
          setHeaders: { Authorization: `Bearer ${token}` },
        })
      );
    })
  );
};
