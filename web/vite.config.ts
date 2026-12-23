import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      // Sign-in navigates to /api routes, which must reach the API, not the cached app.
      workbox: { navigateFallbackDenylist: [/^\/api\//] },
      manifest: {
        name: 'Riffbook',
        short_name: 'Riffbook',
        description: 'Store, convert and play tablature.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#1b1f24',
        background_color: '#1b1f24',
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
  },
});
