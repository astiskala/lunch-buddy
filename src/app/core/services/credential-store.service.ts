/**
 * @fileoverview Sign-in credentials, kept in IndexedDB so the service worker
 * can use them too. Lunch Money rotates OAuth refresh tokens, so tabs and the
 * service worker must read and write the latest grant here while holding the
 * `lunchbuddy_oauth_refresh` Web Lock.
 */
import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { LoggerService } from './logger.service';

// Must match public/custom-service-worker.js.
const DB_NAME = 'lunchbuddy-background';
const DB_VERSION = 1;
const CONFIG_STORE = 'config';
const STATE_STORE = 'state';
const OAUTH_KEY = 'oauth';
const API_KEY_KEY = 'apiKey';

export interface StoredOAuthRecord {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  userId: number | null;
  accountId: number | null;
  // When these tokens were issued.
  updatedAt: number;
  issuer?: string;
  // What the service worker needs to refresh without the page.
  tokenEndpoint?: string;
  clientId: string;
}

export interface StoredCredentials {
  // False when IndexedDB could not be read, so nothing is known.
  available: boolean;
  oauth?: StoredOAuthRecord;
  apiKey?: string;
}

/**
 * Holds at most one credential: saving an OAuth grant removes the API key and
 * the other way round. Writes resolve to whether they were saved.
 */
@Injectable({ providedIn: 'root' })
export class CredentialStore {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly logger = inject(LoggerService);

  async read(): Promise<StoredCredentials> {
    const results = await this.run('readonly', store => [
      store.get(OAUTH_KEY),
      store.get(API_KEY_KEY),
    ]);
    if (!results) {
      return { available: false };
    }

    const [oauth, apiKey] = results;
    return {
      available: true,
      oauth: isOAuthRecord(oauth) ? oauth : undefined,
      apiKey: typeof apiKey === 'string' && apiKey ? apiKey : undefined,
    };
  }

  async writeOAuth(record: StoredOAuthRecord): Promise<boolean> {
    const results = await this.run('readwrite', store => [
      store.put(record, OAUTH_KEY),
      store.delete(API_KEY_KEY),
    ]);
    return results !== undefined;
  }

  async writeApiKey(apiKey: string): Promise<boolean> {
    const results = await this.run('readwrite', store => [
      store.put(apiKey, API_KEY_KEY),
      store.delete(OAUTH_KEY),
    ]);
    return results !== undefined;
  }

  async clearOAuthIf(
    shouldClear: (record: StoredOAuthRecord) => boolean
  ): Promise<void> {
    await this.run('readwrite', store => {
      const request = store.get(OAUTH_KEY);
      request.addEventListener('success', () => {
        const record: unknown = request.result;
        if (isOAuthRecord(record) && shouldClear(record)) {
          store.delete(OAUTH_KEY);
        }
      });
      return [request];
    });
  }

  async clear(): Promise<boolean> {
    const results = await this.run('readwrite', store => [
      store.delete(OAUTH_KEY),
      store.delete(API_KEY_KEY),
    ]);
    return results !== undefined;
  }

  /**
   * Runs the requests in one transaction and resolves to their results, or to
   * undefined when IndexedDB is unavailable or the transaction fails.
   */
  private async run(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest[]
  ): Promise<unknown[] | undefined> {
    const db = await this.open();
    if (!db) {
      return undefined;
    }

    try {
      return await new Promise<unknown[] | undefined>(resolve => {
        const tx = db.transaction(CONFIG_STORE, mode);
        const requests = operation(tx.objectStore(CONFIG_STORE));
        const fail = () => {
          this.logger.warn('CredentialStore: transaction failed', tx.error);
          resolve(undefined);
        };
        tx.addEventListener('complete', () => {
          resolve(requests.map(request => request.result as unknown));
        });
        tx.addEventListener('error', fail);
        tx.addEventListener('abort', fail);
      });
    } catch (error: unknown) {
      this.logger.warn('CredentialStore: transaction failed', error);
      return undefined;
    } finally {
      // Keep no connection open so clearing site data is never blocked.
      db.close();
    }
  }

  private open(): Promise<IDBDatabase | undefined> {
    if (!isPlatformBrowser(this.platformId) || !('indexedDB' in globalThis)) {
      return Promise.resolve(undefined);
    }

    return new Promise(resolve => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.addEventListener('upgradeneeded', () => {
          const db = request.result;
          for (const name of [CONFIG_STORE, STATE_STORE]) {
            if (!db.objectStoreNames.contains(name)) {
              db.createObjectStore(name);
            }
          }
        });
        request.addEventListener('success', () => {
          resolve(request.result);
        });
        request.addEventListener('error', () => {
          this.logger.warn('CredentialStore: could not open IndexedDB');
          resolve(undefined);
        });
      } catch (error: unknown) {
        this.logger.warn('CredentialStore: could not open IndexedDB', error);
        resolve(undefined);
      }
    });
  }
}

const isOAuthRecord = (value: unknown): value is StoredOAuthRecord => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const record = value as Partial<StoredOAuthRecord>;
  return (
    typeof record.accessToken === 'string' &&
    typeof record.expiresAt === 'number' &&
    typeof record.updatedAt === 'number'
  );
};
