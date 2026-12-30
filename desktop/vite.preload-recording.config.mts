import path from 'node:path';
import { defineConfig } from 'vite';
import { startupTiming } from './vite.startup.mts';

export default defineConfig({
  plugins: [startupTiming('preload-recording')],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: {
    ...(process.env.BUILDER_ELECTRON === 'true'
      ? {
          ssr: path.resolve(import.meta.dirname, 'src/windows/screen-recording/preload.ts'),
          outDir: path.resolve(import.meta.dirname, '.vite/build'),
          emptyOutDir: false,
        }
      : {}),
    rollupOptions: {
      external: ['electron'],
      output: { format: 'cjs', entryFileNames: 'preload-recording.js', codeSplitting: false },
    },
  },
});
