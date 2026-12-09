import { NgOptimizedImage } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { LoggerService } from '../../core/services/logger.service';
import { OAuthService } from '../../core/services/oauth.service';

@Component({
  selector: 'app-login-page',
  templateUrl: './login-page.component.html',
  styleUrls: ['./login-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgOptimizedImage],
})
export class LoginPageComponent {
  private readonly logger = inject(LoggerService);
  private readonly oauthService = inject(OAuthService);

  protected readonly isRedirecting = signal(false);
  protected readonly errorMessage = signal('');

  protected async onSignIn(): Promise<void> {
    this.errorMessage.set('');
    this.isRedirecting.set(true);

    try {
      await this.oauthService.startAuthorization();
    } catch (error: unknown) {
      this.logger.error('LoginPageComponent: failed to start sign-in', error);
      this.errorMessage.set(
        'We could not reach Lunch Money. Please try again.'
      );
      this.isRedirecting.set(false);
    }
  }
}
