/// <reference types="vitest/config" />
import vue from '@vitejs/plugin-vue';
import react from '@vitejs/plugin-react';
import dns from 'node:dns';
import path from 'path';
import { defineConfig, normalizePath } from 'vite';
import { startupTiming } from './vite.startup.mts';
import vueDevTools from 'vite-plugin-vue-devtools';

// Avoid Windows binding localhost to IPv6 ::1 only (breaks when ::1 loopback returns EACCES).
dns.setDefaultResultOrder('ipv4first');

const isBuilderElectron = process.env.BUILDER_ELECTRON === 'true';

// https://vitejs.dev/config
export default defineConfig({
  base: './',
  // Forge clears .vite on each launch.
  cacheDir: 'node_modules/.cache/vite/main_window',
  optimizeDeps: {
    include: [
      'pinia',
      'react',
      'react-dom',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      'tldraw',
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/language',
      'pixi.js',
      'pixi.js/unsafe-eval',
      'framer-motion',
      '@chenglou/pretext',
      'three',
    ],
  },
  plugins: [
    startupTiming('renderer'),
    react(),
    vue({
      template: {
        compilerOptions: {
          isCustomElement: (tag) => tag === 'webview' || tag.startsWith('gt-'),
        },
      },
    }),
    vueDevTools(),
  ],
  css: {
    preprocessorOptions: {
      scss: {
        importers: [],
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      react: path.resolve(import.meta.dirname, '../node_modules/react'),
      'react-dom': path.resolve(import.meta.dirname, '../node_modules/react-dom'),
      '@radix-ui/react-slot': path.resolve(
        import.meta.dirname,
        '../node_modules/@radix-ui/react-slot/dist/index.mjs'
      ),
      '@radix-ui/react-compose-refs': path.resolve(
        import.meta.dirname,
        '../node_modules/@radix-ui/react-compose-refs/dist/index.mjs'
      ),
    },
    dedupe: [
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/language',
      '@codemirror/autocomplete',
      'react',
      'react-dom',
    ],
    preserveSymlinks: false,
  },
  server: {
    host: 'localhost',
    port: 22001,
    strictPort: true,
    watch: {
      // Test runs can leave thousands of generated files in nested renderer builds.
      ignored: ['.cache', 'output', 'out', 'dist', 'tmp'].map(
        (dir) => `${normalizePath(path.resolve(import.meta.dirname, dir))}/**`
      ),
    },
  },
  build: {
    cssMinify: 'esbuild',
    ...(isBuilderElectron
      ? {
          outDir: path.resolve(import.meta.dirname, '.vite/renderer/main_window'),
          emptyOutDir: true,
        }
      : {}),
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, 'index.html'),
        host_overlay: path.resolve(import.meta.dirname, 'host_overlay.html'),
        func: path.resolve(import.meta.dirname, 'index_func.html'),
        terminal: path.resolve(import.meta.dirname, 'index_terminal.html'),
        splash: path.resolve(import.meta.dirname, 'splash.html'),
        notification: path.resolve(import.meta.dirname, 'notification.html'),
        clipboard: path.resolve(import.meta.dirname, 'clipboard.html'),
        clipboard_text_preview: path.resolve(import.meta.dirname, 'clipboard_text_preview.html'),
        quick_note: path.resolve(import.meta.dirname, 'quick_note.html'),
        screen_recording: path.resolve(import.meta.dirname, 'screen_recording.html'),
        quick_launcher: path.resolve(import.meta.dirname, 'quick_launcher.html'),
        workspace_window: path.resolve(import.meta.dirname, 'workspace_window.html'),
        plugin_window: path.resolve(import.meta.dirname, 'plugin_window.html'),
        desktop_widget: path.resolve(import.meta.dirname, 'desktop_widget.html'),
        tray_menu: path.resolve(import.meta.dirname, 'tray_menu.html'),
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['vite.renderer.config.test.ts', 'src/windows/**/*.test.ts'],
  },
});
