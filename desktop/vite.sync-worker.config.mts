import path from 'node:path';
import { defineConfig } from 'vite';
import { startupTiming } from './vite.startup.mts';

const enableDevInspectSourceMap =
  process.env.GUYANTOOLS_DEV_INSPECT === '1' && process.env.BUILDER_ELECTRON !== 'true';

export default defineConfig({
  plugins: [startupTiming('sync-worker')],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: {
    ssr: true,
    outDir: path.resolve(import.meta.dirname, '.vite/build'),
    emptyOutDir: false,
    sourcemap: enableDevInspectSourceMap,
    rollupOptions: {
      input: path.resolve(import.meta.dirname, 'src/main/sync/sync_worker_entry.ts'),
      external: ['electron', '@guyantools/core'],
      output: { format: 'cjs', entryFileNames: 'sync-worker.js' },
    },
  },
});
