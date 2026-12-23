/** After an enqueue: a Background Sync tag where the browser has one (Chromium/Android). */
export async function requestSync(): Promise<void> {
  // iOS has no SyncManager: the page drains on open, on `online`, every 30 s and on Sync now.
  if (!('serviceWorker' in navigator) || !('SyncManager' in window)) return;
  const reg = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
    sync: { register(tag: string): Promise<void> };
  };
  await reg.sync.register('og-outbox');
}

const PERSIST_KEY = 'og-storage-persisted';

/** Asks once for persistent storage (queued photos must survive eviction); the answer is kept. */
export async function persistOnce(): Promise<boolean | null> {
  const asked = localStorage.getItem(PERSIST_KEY);
  if (asked !== null) return asked === 'true';
  // Plain HTTP has no navigator.storage.
  if (!('storage' in navigator)) return null;
  const granted = await navigator.storage.persist();
  localStorage.setItem(PERSIST_KEY, String(granted));
  return granted;
}
