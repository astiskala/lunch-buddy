import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { vi } from 'vitest';
import { LoginPageComponent } from './login-page.component';
import { OAuthService } from '../../core/services/oauth.service';
import { createDeferred } from '../../../test/deferred';

describe('LoginPageComponent', () => {
  let fixture: ComponentFixture<LoginPageComponent>;
  let nativeElement: HTMLElement;
  let oauthService: { startAuthorization: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    oauthService = { startAuthorization: vi.fn() };

    await TestBed.configureTestingModule({
      imports: [LoginPageComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: OAuthService, useValue: oauthService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(LoginPageComponent);
    fixture.detectChanges();
    nativeElement = fixture.nativeElement as HTMLElement;
  });

  const signInButton = (): HTMLButtonElement => {
    const button = nativeElement
      .querySelector('.oauth-sign-in')
      ?.querySelector<HTMLButtonElement>(':scope > button');
    if (!button) {
      throw new Error('Expected the sign-in button to exist.');
    }
    return button;
  };

  it('offers only OAuth sign-in', () => {
    expect(signInButton().textContent.trim()).toBe('Sign in with Lunch Money');
    expect(nativeElement.querySelector('input')).toBeNull();
    expect(nativeElement.querySelector('form')).toBeNull();
  });

  it('starts authorization and disables the button while redirecting', async () => {
    const pending = createDeferred<undefined>();
    oauthService.startAuthorization.mockReturnValue(pending.promise);

    signInButton().click();
    await fixture.whenStable();

    expect(oauthService.startAuthorization).toHaveBeenCalledTimes(1);
    expect(signInButton().disabled).toBe(true);
    expect(signInButton().textContent.trim()).toBe(
      'Redirecting to Lunch Money...'
    );
  });

  it('shows an error and re-enables the button when sign-in cannot start', async () => {
    oauthService.startAuthorization.mockRejectedValue(new Error('offline'));

    signInButton().click();
    await fixture.whenStable();

    expect(signInButton().disabled).toBe(false);
    expect(
      nativeElement.querySelector('[role="alert"]')?.textContent.trim()
    ).toBe('We could not reach Lunch Money. Please try again.');
  });

  describe('returning from Lunch Money with the Back button', () => {
    const startRedirect = async () => {
      oauthService.startAuthorization.mockReturnValue(
        createDeferred<undefined>().promise
      );
      signInButton().click();
      await fixture.whenStable();
      expect(signInButton().disabled).toBe(true);
    };

    it('re-enables the button when the page is restored from the cache', async () => {
      await startRedirect();

      globalThis.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true })
      );
      await fixture.whenStable();

      expect(signInButton().disabled).toBe(false);
      expect(signInButton().textContent.trim()).toBe(
        'Sign in with Lunch Money'
      );
    });

    it('ignores a normal page load', async () => {
      await startRedirect();

      globalThis.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: false })
      );
      await fixture.whenStable();

      expect(signInButton().disabled).toBe(true);
    });
  });
});
