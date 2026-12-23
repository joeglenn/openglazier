import react from '@vitejs/plugin-react';
import { msw } from 'msw/vite';
import { defaultClientConditions, defineConfig, type ProxyOptions } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const API = 'http://127.0.0.1:3000';
const proxy: Record<string, ProxyOptions> = Object.fromEntries(
  ['/api', '/healthz', '/readyz'].map((path) => [path, { target: API, xfwd: true }]),
);

export default defineConfig({
  resolve: { conditions: ['@openglazier/source', ...defaultClientConditions] },
  server: { proxy },
  preview: { proxy },
  plugins: [
    react(),
    // Serves mockServiceWorker.js on the dev server only; nothing reaches the build.
    { ...msw({ mode: 'worker-only' }), apply: 'serve' },
    VitePWA({
      // src/sw.ts: the same app-shell precache plus the field outbox's background sync.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      pwaAssets: { image: 'public/icon.svg', preset: 'minimal-2023', includeHtmlHeadLinks: true },
      manifest: {
        name: 'OpenGlazier',
        short_name: 'OpenGlazier',
        description: 'Run your glass business: quotes, jobs, schedule and designs.',
        theme_color: '#0b3d4f',
        background_color: '#ffffff',
        display: 'standalone',
        // Installed, it opens on today's visits; the field header links to the office.
        start_url: '/field',
        shortcuts: [{ name: 'Today', url: '/field' }],
      },
      injectManifest: {
        // App shell only: API responses are never cached (no runtime caching in sw.ts). No
        // webmanifest: the plugin adds it, and a second entry makes the worker throw on install.
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
      },
    }),
  ],
});
