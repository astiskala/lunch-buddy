import { vi } from 'vitest';
import {
  StoredCredentials,
  StoredOAuthRecord,
} from '../app/core/services/credential-store.service';

/**
 * In-memory stand-in for CredentialStore, shared with the service worker in
 * the real app. Set `available` to false to simulate missing IndexedDB, or
 * `failWrites` to simulate a full or broken database.
 */
export class FakeCredentialStore {
  available = true;
  failWrites = false;
  oauth: StoredOAuthRecord | undefined;
  apiKey: string | undefined;

  read = vi.fn((): Promise<StoredCredentials> =>
    Promise.resolve(
      this.available
        ? { available: true, oauth: this.oauth, apiKey: this.apiKey }
        : { available: false }
    )
  );

  writeOAuth = vi.fn((record: StoredOAuthRecord) =>
    this.write(() => {
      this.oauth = record;
      this.apiKey = undefined;
    })
  );

  writeApiKey = vi.fn((apiKey: string) =>
    this.write(() => {
      this.apiKey = apiKey;
      this.oauth = undefined;
    })
  );

  clearOAuthIf = vi.fn(
    async (shouldClear: (record: StoredOAuthRecord) => boolean) => {
      if (this.oauth && shouldClear(this.oauth)) {
        await this.write(() => {
          this.oauth = undefined;
        });
      }
    }
  );

  clear = vi.fn(() =>
    this.write(() => {
      this.oauth = undefined;
      this.apiKey = undefined;
    })
  );

  private write(apply: () => void): Promise<boolean> {
    if (!this.available || this.failWrites) {
      return Promise.resolve(false);
    }
    apply();
    return Promise.resolve(true);
  }
}
