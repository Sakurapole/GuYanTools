/// <reference types="vitest/config" />
import vue from '@vitejs/plugin-vue';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';
import vueDevTools from 'vite-plugin-vue-devtools';

const isBuilderElectron = process.env.BUILDER_ELECTRON === 'true';

// https://vitejs.dev/config
export default defineConfig({
  base: './',
  cacheDir: '.vite/cache/main_window',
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
    ],
  },
  plugins: [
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
      '@': path.resolve(__dirname, 'src'),
      react: path.resolve(__dirname, '../node_modules/react'),
      'react-dom': path.resolve(__dirname, '../node_modules/react-dom'),
      '@radix-ui/react-slot': path.resolve(
        __dirname,
        '../node_modules/@radix-ui/react-slot/dist/index.mjs'
      ),
      '@radix-ui/react-compose-refs': path.resolve(
        __dirname,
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
  },
  build: {
    ...(isBuilderElectron
      ? {
          outDir: path.resolve(__dirname, '.vite/renderer/main_window'),
          emptyOutDir: true,
        }
      : {}),
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        host_overlay: path.resolve(__dirname, 'host_overlay.html'),
        func: path.resolve(__dirname, 'index_func.html'),
        terminal: path.resolve(__dirname, 'index_terminal.html'),
        splash: path.resolve(__dirname, 'splash.html'),
        notification: path.resolve(__dirname, 'notification.html'),
        clipboard: path.resolve(__dirname, 'clipboard.html'),
        clipboard_text_preview: path.resolve(__dirname, 'clipboard_text_preview.html'),
        quick_note: path.resolve(__dirname, 'quick_note.html'),
        quick_launcher: path.resolve(__dirname, 'quick_launcher.html'),
        pin_image: path.resolve(__dirname, 'pin_image.html'),
        workspace_window: path.resolve(__dirname, 'workspace_window.html'),
        plugin_window: path.resolve(__dirname, 'plugin_window.html'),
        ai_canvas_preview: path.resolve(__dirname, 'ai_canvas_preview.html'),
        tray_menu: path.resolve(__dirname, 'tray_menu.html'),
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['vite.renderer.config.test.ts', 'src/windows/**/*.test.ts'],
  },
});
