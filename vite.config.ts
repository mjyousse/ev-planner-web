import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { outDir: 'dist', chunkSizeWarningLimit: 1200, rollupOptions: { output: { manualChunks: { maplibre: ['maplibre-gl'] } } } },
  worker: { format: 'es' },
  test: { environment: 'node', testTimeout: 20_000 },
} as any);
