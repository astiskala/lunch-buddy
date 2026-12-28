import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { vi } from 'vitest';
import { LoggerService } from './logger.service';
import { CredentialStore, StoredOAuthRecord } from './credential-store.service';

type Listener = () => void;

// Just enough of IndexedDB for one key-value object store per name.
class FakeTarget {
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string): void {
    const listeners = this.listeners.get(type) ?? [];
    for (const listener of listeners) {
      listener();
    }
  }
}

class FakeDatabase {
  readonly stores = new Map<string, Map<string, unknown>>();
  failTransactions = false;
  close = vi.fn();

  readonly objectStoreNames = {
    contains: (name: string) => this.stores.has(name),
  };

  createObjectStore(name: string): void {
    this.stores.set(name, new Map());
  }

  transaction(name: string): FakeTarget & {
    error: Error | null;
    objectStore: () => unknown;
  } {
    const store = this.stores.get(name);
    if (!store) {
      throw new Error(`No object store ${name}`);
    }
    const tx = Object.assign(new FakeTarget(), {
      error: null as Error | null,
      objectStore: () => ({
        get: (key: string) => {
          const request = Object.assign(new FakeTarget(), {
            result: store.get(key),
          });
          queueMicrotask(() => {
            request.emit('success');
          });
          return request;
        },
        put: (value: unknown, key: string) => {
          store.set(key, value);
          return { result: key };
        },
        delete: (key: string) => {
          store.delete(key);
          return { result: undefined };
        },
      }),
    });
    setTimeout(() => {
      if (this.failTransactions) {
        tx.error = new Error('write failed');
        tx.emit('error');
      } else {
        tx.emit('complete');
      }
    }, 0);
    return tx;
  }
}

const record: StoredOAuthRecord = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: 123,
  userId: 1,
  accountId: 2,
  updatedAt: 1,
  tokenEndpoint: 'https://api-alpha.lunchmoney.dev/oauth/token',
  clientId: 'client-1',
};

describe('CredentialStore', () => {
  let database: FakeDatabase;
  let openFails: boolean;
  let logger: { warn: ReturnType<typeof vi.fn> };
  const originalIndexedDb = Object.getOwnPropertyDescriptor(
    globalThis,
    'indexedDB'
  );

  const setIndexedDb = (value: unknown) => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value,
      configurable: true,
      writable: true,
    });
  };

  const createStore = (platformId = 'browser'): CredentialStore => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: PLATFORM_ID, useValue: platformId },
        { provide: LoggerService, useValue: logger },
      ],
    });
    return TestBed.inject(CredentialStore);
  };

  beforeEach(() => {
    database = new FakeDatabase();
    openFails = false;
    logger = { warn: vi.fn() };
    setIndexedDb({
      open: () => {
        const request = Object.assign(new FakeTarget(), { result: database });
        setTimeout(() => {
          if (openFails) {
            request.emit('error');
            return;
          }
          if (database.stores.size === 0) {
            request.emit('upgradeneeded');
          }
          request.emit('success');
        }, 0);
        return request;
      },
    });
  });

  afterEach(() => {
    if (originalIndexedDb) {
      Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
    } else {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
  });

  it('creates the service worker stores and round-trips an OAuth grant', async () => {
    const store = createStore();

    expect(await store.writeOAuth(record)).toBe(true);

    expect([...database.stores.keys()]).toEqual(['config', 'state']);
    expect(await store.read()).toEqual({
      available: true,
      oauth: record,
      apiKey: undefined,
    });
    expect(database.close).toHaveBeenCalled();
  });

  it('keeps one credential at a time', async () => {
    const store = createStore();

    await store.writeOAuth(record);
    await store.writeApiKey('api-key-1');
    expect(await store.read()).toEqual({
      available: true,
      oauth: undefined,
      apiKey: 'api-key-1',
    });

    await store.writeOAuth(record);
    const credentials = await store.read();
    expect(credentials.apiKey).toBeUndefined();
  });

  it('clears both credentials', async () => {
    const store = createStore();
    await store.writeApiKey('api-key-1');

    expect(await store.clear()).toBe(true);

    expect(await store.read()).toEqual({
      available: true,
      oauth: undefined,
      apiKey: undefined,
    });
  });

  it('only clears an OAuth grant that still matches the removal condition', async () => {
    const store = createStore();
    await store.writeOAuth(record);
    const matchesGrant = (grant: StoredOAuthRecord) =>
      grant.accessToken === record.accessToken;

    const replacement = { ...record, accessToken: 'access-2' };
    await store.writeOAuth(replacement);
    await store.clearOAuthIf(matchesGrant);
    expect(await store.read()).toMatchObject({ oauth: replacement });

    await store.writeOAuth(record);
    await store.clearOAuthIf(matchesGrant);
    expect(await store.read()).toMatchObject({ oauth: undefined });

    await store.writeApiKey('api-key-1');
    await store.clearOAuthIf(matchesGrant);
    expect(await store.read()).toMatchObject({ apiKey: 'api-key-1' });
  });

  it('ignores malformed values', async () => {
    const store = createStore();
    await store.writeOAuth({ ...record, updatedAt: undefined } as never);
    database.stores.get('config')?.set('apiKey', 42);

    expect(await store.read()).toEqual({
      available: true,
      oauth: undefined,
      apiKey: undefined,
    });
  });

  it('reports a failed transaction', async () => {
    const store = createStore();
    database.failTransactions = true;

    expect(await store.writeApiKey('api-key-1')).toBe(false);
    expect(await store.read()).toEqual({ available: false });
    expect(logger.warn).toHaveBeenCalledWith(
      'CredentialStore: transaction failed',
      expect.any(Error)
    );
  });

  it('is unavailable when the database cannot be opened', async () => {
    openFails = true;
    const store = createStore();

    expect(await store.read()).toEqual({ available: false });
    expect(await store.clear()).toBe(false);
  });

  it('is unavailable without IndexedDB', async () => {
    Reflect.deleteProperty(globalThis, 'indexedDB');
    const store = createStore();

    expect(await store.read()).toEqual({ available: false });
  });

  it('does nothing outside the browser', async () => {
    const store = createStore('server');

    expect(await store.writeOAuth(record)).toBe(false);
    expect(database.stores.size).toBe(0);
  });
});
