import {
  HttpErrorResponse,
  HttpHandlerFn,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { environment } from '../../../environments/environment';

const LUNCH_MONEY_API_ORIGINS = new Set([
  'https://api.lunchmoney.dev',
  'https://api-alpha.lunchmoney.dev',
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

const trimTrailingSlashes = (value: string): string => {
  let result = value;
  while (result.endsWith('/')) {
    result = result.slice(0, -1);
  }
  return result;
};

/**
 * Moves a request built against the configured API base onto the API base of
 * the current credential, such as the host that issued an OAuth token.
 */
const rebase = (
  request: HttpRequest<unknown>,
  apiBase: string
): HttpRequest<unknown> => {
  try {
    const documentBase = document.baseURI;
    const from = trimTrailingSlashes(
      new URL(environment.lunchmoneyApiBase, documentBase).href
    );
    const to = trimTrailingSlashes(new URL(apiBase, documentBase).href);
    const url = new URL(request.url, documentBase).href;
    const matchesBase = url === from || url.startsWith(`${from}/`);
    return from === to || !matchesBase
      ? request
      : request.clone({ url: `${to}${url.slice(from.length)}` });
  } catch {
    return request;
  }
};

const withBearer = (request: HttpRequest<unknown>, token: string) =>
  request.clone({ setHeaders: { Authorization: `Bearer ${token}` } });

export const lunchmoneyInterceptor: HttpInterceptorFn = (
  request: HttpRequest<unknown>,
  next: HttpHandlerFn
) => {
  if (!isLunchMoneyRequest(request.url)) {
    return next(request);
  }

  const authService = inject(AuthService);
  return from(authService.getAccessToken()).pipe(
    switchMap(token => {
      if (!token) {
        return next(request);
      }

      const target = rebase(request, authService.getApiBase());
      return next(withBearer(target, token)).pipe(
        catchError((error: unknown) => {
          if (!(error instanceof HttpErrorResponse) || error.status !== 401) {
            return throwError(() => error);
          }

          // Refresh at most once and retry at most once; never loop.
          return from(authService.handleUnauthorized(token)).pipe(
            switchMap(freshToken =>
              freshToken
                ? next(withBearer(target, freshToken))
                : throwError(() => error)
            )
          );
        })
      );
    })
  );
};
