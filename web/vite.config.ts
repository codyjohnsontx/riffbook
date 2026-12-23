import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

// The API the dev and preview servers forward /api to. It listens on 5010 by default.
const apiTarget = process.env.RIFFBOOK_API_URL ?? 'http://localhost:5010';

export default defineConfig({
  server: {
    proxy: {
      '/api': {
        target: apiTarget,
        configure(proxy) {
          // Answer 502 when the API is not running, as a gateway in front of a sleeping host does.
          proxy.on('error', (_error, _request, response) => {
            if ('writeHead' in response && !response.headersSent) {
              response.writeHead(502).end();
            }
          });
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: {
        // /api belongs to the server: the service worker must not answer a navigation
        // there (such as the sign-in redirect) with the app page. It has no runtime
        // caching either, so API responses always come from the network.
        navigateFallbackDenylist: [/^\/api\//],
      },
      manifest: {
        name: 'Riffbook',
        short_name: 'Riffbook',
        description: 'Store, convert and play tablature.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#fbf8f1',
        background_color: '#fbf8f1',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test-setup.ts'],
  },
});
