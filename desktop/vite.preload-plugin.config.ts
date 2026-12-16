import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    ssr: path.resolve(__dirname, 'src/core/plugin_core/preload.plugin.ts'),
    outDir: '.vite/build',
    emptyOutDir: false,
    rollupOptions: {
      external: ['electron'],
      output: {
        format: 'cjs',
        entryFileNames: 'preload-plugin.js',
        inlineDynamicImports: true,
      },
    },
  },
});
