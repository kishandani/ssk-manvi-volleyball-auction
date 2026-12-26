import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.VITE_BASE_PATH || '/auction/';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['volleyball.svg'],
      manifest: {
        name: 'SSK Manvi Volleyball Player Auction',
        short_name: 'SSK Auction',
        description: 'Live volleyball player auction for SSK Manvi',
        theme_color: '#090d15',
        background_color: '#090d15',
        display: 'standalone',
        start_url: base,
        icons: [{ src: `${base}volleyball.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
    }),
  ],
});
