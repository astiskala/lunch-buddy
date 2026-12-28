import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { filter, firstValueFrom } from 'rxjs';

import { LoggerService } from './logger.service';
import { OAUTH_CALLBACK_PATH } from './oauth.service';

@Injectable({
  providedIn: 'root',
})
export class AppUpdateService {
  private readonly logger = inject(LoggerService);
  private readonly swUpdate = inject(SwUpdate, { optional: true });
  private readonly router = inject(Router, { optional: true });

  constructor() {
    if (!this.swUpdate?.isEnabled) {
      this.logger.debug('AppUpdateService: service worker updates disabled');
      return;
    }

    this.subscribeToUpdates();
  }

  /**
   * Initialize the service and trigger a check for service worker updates.
   * Call this from an application lifecycle hook (for example, AppComponent.ngOnInit).
   */
  public async init(): Promise<void> {
    if (!this.swUpdate?.isEnabled) {
      return;
    }

    try {
      await this.swUpdate.checkForUpdate();
    } catch (error: unknown) {
      this.logger.warn('AppUpdateService: checkForUpdate failed', error);
    }
  }

  private subscribeToUpdates(): void {
    this.swUpdate?.versionUpdates.subscribe(event => {
      if (event.type !== 'VERSION_READY') {
        return;
      }

      void this.activateAndReload();
    });
  }

  private async activateAndReload(): Promise<void> {
    // Reloading the OAuth callback would replay a code that is already
    // spent, and new chunks could break the dashboard it navigates to.
    if (this.isOnOAuthCallback()) {
      this.logger.info(
        'AppUpdateService: new version ready, waiting for sign-in to finish'
      );
      await this.leftOAuthCallback();
    }

    this.logger.info('AppUpdateService: new version ready, activating');
    try {
      await this.swUpdate?.activateUpdate();
    } catch (error) {
      this.logger.warn('AppUpdateService: activateUpdate failed', error);
    } finally {
      this.reloadWindow();
    }
  }

  private isOnOAuthCallback(): boolean {
    return isOAuthCallbackUrl(globalThis.location.pathname);
  }

  private async leftOAuthCallback(): Promise<void> {
    if (!this.router) {
      return;
    }
    await firstValueFrom(
      this.router.events.pipe(
        filter(
          (event): event is NavigationEnd =>
            event instanceof NavigationEnd &&
            !isOAuthCallbackUrl(event.urlAfterRedirects)
        )
      )
    );
  }

  protected reloadWindow(): void {
    globalThis.window.location.reload();
  }
}

const isOAuthCallbackUrl = (url: string): boolean => {
  const path = url.split(/[?#]/, 1)[0];
  return path === OAUTH_CALLBACK_PATH;
};
