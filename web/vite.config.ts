import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    proxy: {
      '/api': { target: 'http://localhost:5010' },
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
        // The typefaces are part of the look, so the installed app keeps them offline.
        globPatterns: ['**/*.{js,css,html,woff2}'],
      },
      manifest: {
        name: 'Riffbook',
        short_name: 'Riffbook',
        description: 'Store, convert and play tablature.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        // The cabinet colour of the look, --tolex in src/look/tokens.css.
        theme_color: '#111113',
        background_color: '#111113',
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
    // Vitest empties style sheets unless told otherwise; the layout tests need these two.
    css: { include: [/(App|library)\.css\?raw$/] },
  },
});
