import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: {
        // The PDF reader is large and only fetched when someone opens a PDF.
        globIgnores: ['**/textPdf.worker-*.js'],
      },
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
  worker: {
    format: 'es',
  },
  test: {
    environment: 'jsdom',
  },
});
