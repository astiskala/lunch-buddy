import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const authGuard = (async () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  return (await authService.isConnected()) ? true : router.parseUrl('/login');
}) satisfies CanActivateFn;
