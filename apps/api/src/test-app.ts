import { pino } from 'pino';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

/** A silent app for `inject` tests, with `/api/_echo` and `/api/_boom` for the error paths. */
export async function buildTestApp() {
  const config = loadConfig({
    DATABASE_URL: 'postgres://unused',
    APP_ENCRYPTION_KEY: 'ab'.repeat(32),
    STORAGE_FS_ROOT: '/nonexistent',
  });
  const app = await buildApp({ config, log: pino({ level: 'silent' }) });
  app.post('/api/_echo', (req) => req.body);
  app.get('/api/_boom', () => {
    throw new Error('pg password=hunter2');
  });
  return app;
}
