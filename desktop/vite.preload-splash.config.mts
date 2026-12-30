import path from 'path';
import { defineConfig } from 'vite';
import { startupTiming } from './vite.startup.mts';

const isBuilderElectron = process.env.BUILDER_ELECTRON === 'true';

export default defineConfig({
  plugins: [startupTiming('preload-splash')],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: {
    ...(isBuilderElectron
      ? {
          ssr: path.resolve(import.meta.dirname, 'src/preload_splash.ts'),
          outDir: path.resolve(import.meta.dirname, '.vite/build'),
          emptyOutDir: false,
        }
      : {}),
    rollupOptions: {
      external: ['electron'],
      output: { format: 'cjs', entryFileNames: 'preload-splash.js', codeSplitting: false },
    },
  },
});
