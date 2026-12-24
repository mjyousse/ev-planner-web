import { defineConfig } from 'vite';

/** One script and one stylesheet, nothing else to fetch. ENTRY=single is the live planner, ENTRY=preview the private preview. */
const entry = process.env.ENTRY ?? 'single';
export default defineConfig({
  publicDir: false,
  build: {
    outDir: `dist-${entry}`, assetsInlineLimit: 1e8, cssCodeSplit: false, chunkSizeWarningLimit: 3000,
    rollupOptions: { input: `src/${entry}.ts`, output: { format: 'iife', inlineDynamicImports: true, entryFileNames: 'app.js', assetFileNames: 'app[extname]' } },
  },
});
