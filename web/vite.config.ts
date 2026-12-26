import { fileURLToPath } from 'node:url';
import { alphaTab } from '@coderline/alphatab-vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // OpenUI's debugging widget is downloaded from a public CDN in development. This stands in for it.
      '@openuidev/devtools': fileURLToPath(new URL('./src/lessons/no-devtools-widget.tsx', import.meta.url)),
    },
  },
  build: {
    // Keeps the licence notices of bundled packages in the built files. alphaTab's (MPL-2.0) asks to stay with its code.
    rolldownOptions: { output: { comments: { legal: true } } },
    // alphaTab is one file of about 1.25 MB that cannot be split. It is only fetched when a tab or a lesson opens.
    chunkSizeWarningLimit: 1300,
  },
  server: {
    proxy: {
      '/api': { target: 'http://localhost:5010' },
    },
  },
  plugins: [
    react(),
    // Bundles alphaTab's worker and audio worklet. It would also copy every
    // font and SoundFont file alphaTab ships; the app imports only the two it
    // uses (see src/player/engine.ts), so the copy is off.
    alphaTab({ assetOutputDir: false }),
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
        // The playing screen, the page of a lesson (with OpenUI), the sheet they share,
        // alphaTab and its music font are fetched when a tab or a lesson opens. Listing
        // them here would make every visitor download them up front.
        globIgnores: ['**/TabView-*', '**/LessonView-*', '**/SheetDisplay-*', '**/alphaTab*', '**/Bravura-*'],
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
    // Vitest empties style sheets unless told otherwise; the layout tests need these.
    css: { include: [/(App|fretboard|lessons|library|look|player|practice|tokens)\.css\?raw$/] },
  },
});
