import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths so the built site works from any folder: GitHub Pages, SharePoint, a USB stick.
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  // MapLibre alone is ~800 kB; that is expected for a mapping app.
  build: { chunkSizeWarningLimit: 1200 },
  test: { environment: 'node' },
});
