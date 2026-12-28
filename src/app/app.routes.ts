import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';
import { loginRedirectGuard } from './core/guards/login-redirect.guard';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: async () => {
      const loginPage = await import('./features/login/login-page.component');
      return loginPage.LoginPageComponent;
    },
    canActivate: [loginRedirectGuard],
  },
  {
    path: 'auth/callback',
    loadComponent: async () => {
      const callbackPage =
        await import('./features/auth-callback/auth-callback.component');
      return callbackPage.AuthCallbackComponent;
    },
  },
  {
    path: 'dashboard',
    loadComponent: async () => {
      const dashboardPage =
        await import('./features/dashboard/dashboard-page.component');
      return dashboardPage.DashboardPageComponent;
    },
    canActivate: [authGuard],
  },
  {
    path: '',
    redirectTo: '/dashboard',
    pathMatch: 'full',
  },
];
