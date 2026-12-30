import path from 'path';
import { buildSync } from 'esbuild';
import { defineConfig } from 'vite';
import { startupTiming } from './vite.startup.mts';

export default defineConfig({
  define: {
    __RESTRICTED_GUEST__: JSON.stringify(
      buildSync({
        entryPoints: [
          path.resolve(import.meta.dirname, 'src/core/plugin_core/restricted_guest.ts'),
        ],
        bundle: true,
        write: false,
        minify: true,
        format: 'iife',
        globalName: 'guest',
        platform: 'browser',
      }).outputFiles[0].text
    ),
  },
  plugins: [startupTiming('preload-plugin')],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    ssr: path.resolve(import.meta.dirname, 'src/core/plugin_core/preload.plugin.ts'),
    outDir: '.vite/build',
    emptyOutDir: false,
    rollupOptions: {
      external: ['electron'],
      output: {
        format: 'cjs',
        entryFileNames: 'preload-plugin.js',
        codeSplitting: false,
      },
    },
  },
});
