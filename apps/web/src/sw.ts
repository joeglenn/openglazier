import { createHandlerBoundToURL, precacheAndRoute, type PrecacheEntry } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { drain } from './features/field/outbox.js';

/**
 * The service worker: the app shell precached (same globs and navigation fallback as Phase 1) and
 * the field outbox drained on Background Sync. No runtime caching: API responses are never cached.
 */

interface SyncEvent extends Event {
  readonly tag: string;
  waitUntil(p: Promise<unknown>): void;
}
declare global {
  /** Replaced by the build with the precache list (vite-plugin-pwa looks for `self.__WB_MANIFEST`). */
  interface Window {
    readonly __WB_MANIFEST: (string | PrecacheEntry)[];
  }
}
interface Sw {
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'sync' | 'activate', fn: (e: SyncEvent) => void): void;
  addEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
}
// The app's tsconfig has the DOM lib, not WebWorker; these few members are all this file uses.
const sw = self as unknown as Sw;

precacheAndRoute(self.__WB_MANIFEST);
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api\//, /^\/internal\//, /^\/healthz/, /^\/readyz/],
  }),
);
// registerType 'autoUpdate': a new build takes over at once.
void sw.skipWaiting();
sw.addEventListener('activate', (e) => {
  e.waitUntil(sw.clients.claim());
});
sw.addEventListener('sync', (e) => {
  if (e.tag === 'og-outbox') e.waitUntil(drain());
});
sw.addEventListener('message', (e) => {
  if (e.data === 'drain') void drain();
});
