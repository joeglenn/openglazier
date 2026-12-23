import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './dark.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { createAppRouter } from './router.js';

async function start() {
  // Both checks are build-time constants, so production drops the mock chunk entirely.
  if (import.meta.env.DEV && import.meta.env.VITE_API_MOCK === '1') {
    const { startMockWorker } = await import('./mocks/browser.js');
    await startMockWorker();
  }
  const root = document.getElementById('root');
  if (root === null) throw new Error('index.html has no #root element');
  createRoot(root).render(
    <StrictMode>
      <App {...createAppRouter()} />
    </StrictMode>,
  );
}

void start();
