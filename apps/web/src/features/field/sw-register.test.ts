import { afterEach, describe, expect, it, vi } from 'vitest';
import { persistOnce, requestSync } from './sw-register.js';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('service worker helpers', () => {
  it('sw-register registers the og-outbox sync tag when SyncManager exists, and does nothing without it (iOS)', async () => {
    const register = vi.fn(() => Promise.resolve());
    const ready = Promise.resolve({ sync: { register } });
    vi.stubGlobal('navigator', { serviceWorker: { ready } });
    await requestSync();
    expect(register).not.toHaveBeenCalled();
    vi.stubGlobal('SyncManager', Object);
    await requestSync();
    expect(register).toHaveBeenCalledWith('og-outbox');
  });

  it('persist() is requested once and its result remembered', async () => {
    const persist = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('navigator', { storage: { persist } });
    expect(await persistOnce()).toBe(true);
    expect(await persistOnce()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
  });
});
