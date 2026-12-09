import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { LoggerService } from '../../core/services/logger.service';
import { LunchMoneyService } from '../../core/services/lunchmoney.service';
import { OAuthError, OAuthService } from '../../core/services/oauth.service';

const ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'You chose not to connect Lunch Buddy to Lunch Money.',
  invalid_state:
    'This sign-in link has expired or was already used. Please try again.',
};
const DEFAULT_ERROR_MESSAGE =
  'We could not connect to Lunch Money. Please try again.';

@Component({
  selector: 'app-auth-callback',
  templateUrl: './auth-callback.component.html',
  styleUrls: ['../login/login-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
})
export class AuthCallbackComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly oauthService = inject(OAuthService);
  private readonly lunchmoneyService = inject(LunchMoneyService);
  private readonly logger = inject(LoggerService);
  private readonly router = inject(Router);

  protected readonly errorMessage = signal('');

  ngOnInit(): void {
    void this.completeSignIn();
  }

  private async completeSignIn(): Promise<void> {
    // Read the query directly and never log it: it carries the code.
    const query = new URLSearchParams(globalThis.location.search);

    // Only undo what this callback stored: a forged or stale callback must
    // not sign out a connection that already exists.
    let storedTokens = false;

    try {
      const tokens = await this.oauthService.completeAuthorization(query);
      this.authService.setOAuthTokens(tokens);
      storedTokens = true;

      const user = await firstValueFrom(this.lunchmoneyService.getUser());
      this.authService.setOAuthIdentity(user.id, user.account_id);

      await this.router.navigate(['/dashboard'], { replaceUrl: true });
    } catch (error: unknown) {
      const code = error instanceof OAuthError ? error.code : 'unknown';
      this.logger.warn('AuthCallbackComponent: OAuth sign-in failed', {
        code,
      });
      if (storedTokens) {
        await this.authService.disconnect();
      }
      this.errorMessage.set(ERROR_MESSAGES[code] ?? DEFAULT_ERROR_MESSAGE);
      await this.router.navigate([], { replaceUrl: true });
    }
  }
}
