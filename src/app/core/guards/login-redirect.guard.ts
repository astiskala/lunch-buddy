import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const loginRedirectGuard = (async () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  return (await authService.isConnected())
    ? router.parseUrl('/dashboard')
    : true;
}) satisfies CanActivateFn;
