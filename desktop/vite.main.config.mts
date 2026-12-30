/// <reference types="vitest/config" />
import path from 'path';
import { defineConfig } from 'vite';
import { startupTiming } from './vite.startup.mts';

const isBuilderElectron = process.env.BUILDER_ELECTRON === 'true';
const enableDevInspectSourceMap =
  process.env.GUYANTOOLS_DEV_INSPECT === '1' && !isBuilderElectron;

// https://vitejs.dev/config
export default defineConfig({
  plugins: [startupTiming('main')],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    ...(isBuilderElectron ? {
      ssr: path.resolve(import.meta.dirname, 'src/main/index.ts'),
      outDir: path.resolve(import.meta.dirname, '.vite/build'),
      // Main, preload, and plugin-preload bundles share this directory.
      // Clearing it during a main rebuild can remove preload.js while an
      // already-running Electron window still points at that path.
      emptyOutDir: false,
    } : {}),
    sourcemap: enableDevInspectSourceMap,
    // 不要压缩,便于调试
    minify: false,
    // 确保 CommonJS 模块被正确处理
    commonjsOptions: {
      transformMixedEsModules: true,
      include: [/multi_platform_core/, /node_modules/]
    },
    rollupOptions: {
      external: [
        'electron',
        '@guyantools/core'
      ],
      // Forge 8 defaults to .cjs. Both build paths use package.json's CommonJS entry.
      output: {
        format: 'cjs',
        entryFileNames: 'index.js',
      },
    }
  },
  define: isBuilderElectron ? {
    MAIN_WINDOW_VITE_DEV_SERVER_URL: 'undefined',
    MAIN_WINDOW_VITE_NAME: JSON.stringify('main_window'),
    SPLASH_WINDOW_VITE_DEV_SERVER_URL: 'undefined',
    SPLASH_WINDOW_VITE_NAME: JSON.stringify('main_window'),
    FUNC_WINDOW_VITE_DEV_SERVER_URL: 'undefined',
    FUNC_WINDOW_VITE_NAME: JSON.stringify('main_window'),
  } : undefined,
  optimizeDeps: {
    // 排除原生模块
    exclude: ['@guyantools/core']
  },
  test: {
    environment: 'node',
    include: ['src/main/**/*.test.ts', 'src/contracts/**/*.test.ts'],
  },
});
