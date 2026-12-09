import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { type Mock, vi } from 'vitest';
import { AuthCallbackComponent } from './auth-callback.component';
import { AuthService } from '../../core/services/auth.service';
import { LunchMoneyService } from '../../core/services/lunchmoney.service';
import { OAuthError, OAuthService } from '../../core/services/oauth.service';

describe('AuthCallbackComponent', () => {
  const tokens = {
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: Date.now() + 3_600_000,
  };

  let oauthService: { completeAuthorization: ReturnType<typeof vi.fn> };
  let authService: {
    setOAuthTokens: ReturnType<typeof vi.fn>;
    setOAuthIdentity: Mock<
      (userId: number, accountId: number) => Promise<void>
    >;
    disconnect: ReturnType<typeof vi.fn>;
  };
  let lunchmoneyService: { getUser: ReturnType<typeof vi.fn> };

  const render = async (onNavigate?: () => void) => {
    TestBed.configureTestingModule({
      imports: [AuthCallbackComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: OAuthService, useValue: oauthService },
        { provide: AuthService, useValue: authService },
        { provide: LunchMoneyService, useValue: lunchmoneyService },
      ],
    });
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockImplementation(() => {
      onNavigate?.();
      return Promise.resolve(true);
    });
    const fixture = TestBed.createComponent(AuthCallbackComponent);
    fixture.detectChanges();
    // Sign-in completes asynchronously; wait until it navigates.
    await vi.waitFor(() => {
      expect(navigate).toHaveBeenCalled();
    });
    fixture.detectChanges();
    return { element: fixture.nativeElement as HTMLElement, navigate };
  };

  beforeEach(() => {
    oauthService = { completeAuthorization: vi.fn().mockResolvedValue(tokens) };
    authService = {
      setOAuthTokens: vi.fn().mockResolvedValue(undefined),
      setOAuthIdentity: vi.fn().mockResolvedValue(undefined),
      disconnect: vi.fn().mockResolvedValue(undefined),
    };
    lunchmoneyService = {
      getUser: vi.fn().mockReturnValue(of({ id: 18_328, account_id: 18_221 })),
    };
  });

  it('stores tokens, binds the identity, and opens the dashboard', async () => {
    const { navigate } = await render();

    expect(authService.setOAuthTokens).toHaveBeenCalledWith(tokens);
    expect(authService.setOAuthIdentity).toHaveBeenCalledWith(18_328, 18_221);
    expect(navigate).toHaveBeenCalledWith(['/dashboard'], { replaceUrl: true });
  });

  it('opens the dashboard only once the identity is saved', async () => {
    let saved = false;
    authService.setOAuthIdentity.mockImplementation(async () => {
      await Promise.resolve();
      saved = true;
    });
    let savedWhenNavigating: boolean | undefined;

    const { navigate } = await render(() => {
      savedWhenNavigating = saved;
    });

    expect(navigate).toHaveBeenCalledWith(['/dashboard'], { replaceUrl: true });
    expect(savedWhenNavigating).toBe(true);
  });

  it('explains a declined authorization', async () => {
    oauthService.completeAuthorization.mockRejectedValue(
      new OAuthError('access_denied', true)
    );

    const { element } = await render();

    expect(element.querySelector('h1')?.textContent).toBe('Sign-in failed');
    expect(element.textContent).toContain('You chose not to connect');
    expect(authService.disconnect).not.toHaveBeenCalled();
  });

  it('discards the new tokens when the identity check fails', async () => {
    lunchmoneyService.getUser.mockReturnValue(
      throwError(() => new Error('401'))
    );

    const { element, navigate } = await render();

    expect(authService.disconnect).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalledWith(['/dashboard'], {
      replaceUrl: true,
    });
    expect(element.textContent).toContain('We could not connect');
  });

  it('does not sign out an existing connection on a forged callback', async () => {
    oauthService.completeAuthorization.mockRejectedValue(
      new OAuthError('invalid_state', true)
    );

    const { element } = await render();

    expect(authService.setOAuthTokens).not.toHaveBeenCalled();
    expect(authService.disconnect).not.toHaveBeenCalled();
    expect(element.textContent).toContain('expired or was already used');
  });
});
