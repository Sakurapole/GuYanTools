import fs from 'node:fs';
import path from 'node:path';
import vue from '@vitejs/plugin-vue';
import react from '@vitejs/plugin-react';
import type { UserConfig } from 'vite';
import { validateProductionManifest } from './manifest';
import { pooledWorkerConfig } from './pooled';
import { verifyWidgetBundle, widgetInputs } from './widgets';

export interface GuYanPluginViteOptions {
  framework: 'vue' | 'react';
  uiEntry?: string;
  workerEntry?: string;
  manifestPath?: string;
  /** Optional source overrides keyed by remote widget id, relative to the plugin root. */
  widgetEntries?: Record<string, string>;
  outDir?: string;
  /** Emit source maps for a local pooled preview. */
  dev?: boolean;
}

export function defineGuYanPluginConfig(options: GuYanPluginViteOptions): UserConfig {
  const uiEntry = path.resolve(options.uiEntry ?? 'index.html');
  const workerEntry = options.workerEntry ? path.resolve(options.workerEntry) : undefined;
  const root = options.manifestPath
    ? path.dirname(path.resolve(options.manifestPath))
    : path.dirname(uiEntry);
  let manifest: Record<string, any> | undefined;
  if (options.manifestPath) {
    manifest = JSON.parse(fs.readFileSync(options.manifestPath, 'utf8'));
    validateProductionManifest(manifest);
  }
  if (manifest?.workerRuntime === 'pooled') {
    return pooledWorkerConfig(root, options, manifest);
  }
  const widgets = widgetInputs(root, manifest?.contributes?.widgets, options.widgetEntries);
  const workerOnly = manifest?.runtime === 'worker' && !manifest.entry.ui;
  const input: Record<string, string> = workerOnly ? {} : { index: uiEntry };
  if (workerEntry) input.worker = workerEntry;
  for (const [name, source] of widgets) input[name] = source;
  return {
    root,
    base: './',
    plugins: [
      options.framework === 'vue' ? vue() : react(),
      widgets.size > 0 && verifyWidgetBundle(widgets, workerEntry ? 'worker.js' : manifest?.entry.worker),
    ],
    server: { host: '127.0.0.1' },
    build: {
      outDir: options.outDir ?? path.resolve('dist'),
      emptyOutDir: true,
      rollupOptions: {
        external: ['fsevents', 'vite', '@vitejs/plugin-vue', '@vitejs/plugin-react', /^node:/],
        input,
        ...(widgets.size ? { preserveEntrySignatures: 'exports-only' as const } : {}),
        output: {
          entryFileNames: (chunk) =>
            widgets.has(chunk.name) || chunk.name === 'worker' ? '[name].js' : 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  };
}
