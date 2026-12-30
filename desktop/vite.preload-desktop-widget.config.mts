import path from 'path';
import { defineConfig } from 'vite';
import { startupTiming } from './vite.startup.mts';

const isBuilderElectron = process.env.BUILDER_ELECTRON === 'true';

export default defineConfig({
  plugins: [startupTiming('preload-desktop-widget')],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: {
    ...(isBuilderElectron
      ? {
          ssr: path.resolve(import.meta.dirname, 'src/windows/desktop-widget/preload.ts'),
          outDir: path.resolve(import.meta.dirname, '.vite/build'),
          emptyOutDir: false,
        }
      : {}),
    rollupOptions: {
      external: ['electron'],
      output: { format: 'cjs', entryFileNames: 'preload-desktop-widget.js', codeSplitting: false },
    },
  },
});
