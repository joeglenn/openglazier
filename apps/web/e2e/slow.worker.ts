import { expose } from 'comlink';
import { designWorkerApi } from '../src/workers/design-api.js';

/** A fake slow module for e2e: busy-waits 1.5 s, then solves, so a test can watch the main thread. */
expose({
  solve(...args: Parameters<typeof designWorkerApi.solve>) {
    const end = performance.now() + 1500;
    while (performance.now() < end) {
      // spin
    }
    return designWorkerApi.solve(...args);
  },
});
