import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: {
    ssr: true,
    outDir: path.resolve(__dirname, '.vite/build'),
    emptyOutDir: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'src/main/sync/sync_worker_entry.ts'),
      external: ['electron', '@guyantools/core'],
      output: { format: 'cjs', entryFileNames: 'sync-worker.js' },
    },
  },
});
