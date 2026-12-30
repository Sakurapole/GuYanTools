import path from 'path';
import { defineConfig } from 'vite';
import { startupTiming } from './vite.startup.mts';

const isBuilderElectron = process.env.BUILDER_ELECTRON === 'true';

// https://vitejs.dev/config
export default defineConfig({
  plugins: [startupTiming('preload')],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    ...(isBuilderElectron ? {
      ssr: path.resolve(import.meta.dirname, 'src/preload.ts'),
      outDir: path.resolve(import.meta.dirname, '.vite/build'),
      emptyOutDir: false,
      minify: false,
    } : {}),
    rollupOptions: {
      external: ['electron'],
      output: {
        format: 'cjs',
        entryFileNames: 'preload.js',
        codeSplitting: false,
      },
    },
  },
});
