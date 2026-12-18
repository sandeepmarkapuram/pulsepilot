import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'PulsePilot',
        short_name: 'PulsePilot',
        description: 'PulsePilot HR: attendance, leaves and team calendar',
        theme_color: '#6366F1',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // HTML is not precached: navigations/API go network-first so new deploys show immediately.
        globPatterns: ['**/*.{js,css,ico,png,svg,woff2}'],
        navigateFallback: null,
        runtimeCaching: [
          { urlPattern: ({ request }) => request.mode === 'navigate', handler: 'NetworkFirst', options: { cacheName: 'html', networkTimeoutSeconds: 4 } },
          { urlPattern: ({ url }) => url.pathname.startsWith('/api') || url.hostname.endsWith('supabase.co'), handler: 'NetworkFirst', options: { cacheName: 'api', networkTimeoutSeconds: 4 } },
        ],
      },
    }),
  ],
  // The repo-root .env holds the shared Supabase credentials.
  envDir: '../..',
  server: { port: 5174 },
});
