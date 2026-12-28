import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { OfflineService } from './offline.service';
import { vi } from 'vitest';

describe('OfflineService', () => {
  let originalOnLineDescriptor: PropertyDescriptor | undefined;
  let service: OfflineService;
  let fetchSpy: ReturnType<typeof vi.fn>;

  const setNavigatorOnline = (value: boolean) => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value,
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    originalOnLineDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      'onLine'
    );
    setNavigatorOnline(true);

    fetchSpy = vi.fn().mockResolvedValue({ ok: true });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), OfflineService],
    });

    service = TestBed.inject(OfflineService);
  });

  afterEach(() => {
    if (originalOnLineDescriptor) {
      Object.defineProperty(navigator, 'onLine', originalOnLineDescriptor);
    } else {
      Reflect.deleteProperty(navigator, 'onLine');
    }
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('exposes initial online/offline state from the navigator', () => {
    expect(service.getOnlineStatus()()).toBe(true);
    expect(service.getOfflineStatus()()).toBe(false);
  });

  it('updates signals when offline/online events are fired', async () => {
    // The offline event should update state immediately.
    globalThis.window.dispatchEvent(new Event('offline'));
    expect(service.getOnlineStatus()()).toBe(false);
    expect(service.getOfflineStatus()()).toBe(true);

    // The online event triggers a connectivity fetch.
    setNavigatorOnline(true);
    globalThis.window.dispatchEvent(new Event('online'));

    // Wait for the fetch in checkConnectivity.
    await Promise.resolve();

    expect(fetchSpy).toHaveBeenCalled();
    expect(service.getOnlineStatus()()).toBe(true);
    expect(service.getOfflineStatus()()).toBe(false);
  });

  it('updates status based on periodic heartbeat', async () => {
    // Initial state is online.
    expect(service.getOnlineStatus()()).toBe(true);

    // Mock fetch to fail for the next heartbeat.
    fetchSpy.mockResolvedValueOnce({ ok: false });

    // Fast-forward 30 seconds.
    vi.advanceTimersByTime(30_000);
    await Promise.resolve();

    expect(fetchSpy).toHaveBeenCalled();
    expect(service.getOnlineStatus()()).toBe(false);
    expect(service.getOfflineStatus()()).toBe(true);

    // Mock fetch to succeed again.
    fetchSpy.mockResolvedValueOnce({ ok: true });

    // Fast-forward another 30 seconds.
    vi.advanceTimersByTime(30_000);
    await Promise.resolve();

    expect(service.getOnlineStatus()()).toBe(true);
  });

  it('immediately marks as offline if navigator.onLine is false during heartbeat', async () => {
    setNavigatorOnline(false);

    // Trigger the heartbeat.
    vi.advanceTimersByTime(30_000);
    await Promise.resolve();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(service.getOnlineStatus()()).toBe(false);
  });

  it('marks the app offline when the heartbeat fails', async () => {
    fetchSpy.mockResolvedValue({ ok: false });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(service.getOfflineStatus()()).toBe(true);

    fetchSpy.mockRejectedValue(new Error('network down'));
    fetchSpy.mockClear();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\/favicon\.ico\?t=\d+$/),
      { method: 'HEAD', cache: 'no-store' }
    );
    expect(service.getOfflineStatus()()).toBe(true);

    fetchSpy.mockResolvedValue({ ok: true });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(service.getOnlineStatus()()).toBe(true);
  });

  it('stays offline when an online event arrives without connectivity', async () => {
    globalThis.window.dispatchEvent(new Event('offline'));
    setNavigatorOnline(false);
    fetchSpy.mockClear();

    globalThis.window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(service.getOfflineStatus()()).toBe(true);
  });

  it('does not start a heartbeat when it starts offline', async () => {
    TestBed.resetTestingModule();
    setNavigatorOnline(false);
    fetchSpy.mockClear();
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), OfflineService],
    });
    const offline = TestBed.inject(OfflineService);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(offline.getOfflineStatus()()).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('stops checking and listening once destroyed', async () => {
    service.ngOnDestroy();
    fetchSpy.mockClear();

    await vi.advanceTimersByTimeAsync(60_000);
    globalThis.window.dispatchEvent(new Event('offline'));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(service.getOnlineStatus()()).toBe(true);
  });
});
