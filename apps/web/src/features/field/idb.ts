/** Promise wrapper over the field app's IndexedDB; runs in the page and the service worker. */
let opened: Promise<IDBDatabase> | undefined;

export function idb(): Promise<IDBDatabase> {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('og-field', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('outbox', { keyPath: 'id' }).createIndex('seq', 'seq');
      db.createObjectStore('snapshots', { keyPath: 'key' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgrading, or the browser closing it: reopen on the next call.
      db.onversionchange = db.onclose = () => {
        db.close();
        opened = undefined;
      };
      resolve(db);
    };
    req.onerror = () => {
      opened = undefined;
      reject(req.error ?? new Error('IndexedDB open failed'));
    };
  });
  return opened;
}

/** One transaction on one store; resolves with `fn`'s request result once the transaction commits. */
export async function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const t = (await idb()).transaction(store, mode);
  return new Promise((resolve, reject) => {
    const req = fn(t.objectStore(store));
    t.oncomplete = () => {
      resolve(req.result);
    };
    t.onerror = t.onabort = () => {
      reject(t.error ?? req.error ?? new Error('IndexedDB transaction failed'));
    };
  });
}
