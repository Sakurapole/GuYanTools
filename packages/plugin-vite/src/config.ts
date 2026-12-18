import fs from 'node:fs';
import path from 'node:path';
import type { UserConfig } from 'vite';
import { validateProductionManifest } from './manifest';
import { pooledWorkerConfig } from './pooled';

export interface GuYanPluginViteOptions {
  framework: 'vue' | 'react';
  uiEntry?: never;
  workerEntry?: string;
  manifestPath?: string;
  /** Optional source overrides keyed by remote widget id, relative to the plugin root. */
  widgetEntries?: Record<string, string>;
  outDir?: string;
  /** Emit source maps for a local pooled preview. */
  dev?: boolean;
}

export function defineGuYanPluginConfig(options: GuYanPluginViteOptions): UserConfig {
  if (options.uiEntry !== undefined || /\.html?$/i.test(options.workerEntry ?? ''))
    throw new Error('PLUGIN_ENTRY_INVALID: pooled builds cannot use HTML inputs');
  const file = path.resolve(options.manifestPath ?? 'guyantools.plugin.json');
  if (!fs.existsSync(file)) throw new Error('PLUGIN_MANIFEST_MISSING: ' + file);
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  validateProductionManifest(manifest);
  return pooledWorkerConfig(path.dirname(file), options, manifest);
}
