import { authGuard } from './auth.guard';
import {
  type AuthServiceGuardSpy,
  type GuardTestContext,
  type RouterGuardSpy,
  setupGuardTestContext,
} from '../../../test/guard-spec.helpers';
import { UrlTree } from '@angular/router';

describe('authGuard', () => {
  let guardContext: GuardTestContext;
  let authService: AuthServiceGuardSpy;
  let router: RouterGuardSpy;

  beforeEach(() => {
    guardContext = setupGuardTestContext();
    authService = guardContext.authService;
    router = guardContext.router;
  });

  it('should allow activation when user is connected', async () => {
    authService.isConnected.mockResolvedValue(true);

    const isResult = await guardContext.runGuard(authGuard);

    expect(isResult).toBe(true);
    expect(router.parseUrl).not.toHaveBeenCalled();
  });

  it('should redirect to login when user is disconnected', async () => {
    authService.isConnected.mockResolvedValue(false);
    const loginUrl = new UrlTree();
    router.parseUrl.mockReturnValue(loginUrl);

    const result = await guardContext.runGuard(authGuard);

    expect(result).toBe(loginUrl);
    expect(router.parseUrl).toHaveBeenCalledWith('/login');
  });
});
