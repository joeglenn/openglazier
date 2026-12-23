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
        start_url: '/',
      },
      workbox: {
        // App shell only: API responses are never cached.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/internal\//, /^\/healthz/, /^\/readyz/],
        runtimeCaching: [],
      },
    }),
  ],
});
