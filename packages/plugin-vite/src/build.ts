import fs from 'node:fs/promises';
import path from 'node:path';
import { build as viteBuild, type InlineConfig } from 'vite';
import { defineGuYanPluginConfig, type GuYanPluginViteOptions } from './config';
import { copyProductionManifest } from './manifest';

export async function buildGuYanPlugin(
  options: GuYanPluginViteOptions
): Promise<{ exitCode: number; outDir: string }> {
  const root = options.manifestPath
    ? path.dirname(path.resolve(options.manifestPath))
    : path.resolve(path.dirname(options.uiEntry ?? 'src/index.html'), '..');
  const outDir = path.resolve(options.outDir ?? path.join(root, 'dist'));
  const config = defineGuYanPluginConfig({ ...options, outDir });
  await viteBuild(config as InlineConfig);
  const uiPath = path.join(outDir, 'index.html');
  const input = config.build?.rollupOptions?.input;
  const hasUi = typeof input === 'object' && 'index' in input;
  if (hasUi && !(await exists(uiPath))) throw new Error(`PLUGIN_BUILD_ENTRY_MISSING: ${uiPath}`);
  const pooled = Boolean(config.build?.lib);
  const workerPath = pooled || options.workerEntry ? path.join(outDir, 'worker.js') : undefined;
  if (workerPath && !(await exists(workerPath)))
    throw new Error(`PLUGIN_BUILD_ENTRY_MISSING: ${workerPath}`);
  if (workerPath && !pooled) {
    await fs.writeFile(
      path.join(outDir, 'worker-bootstrap.js'),
      "import './worker.js';\nawait window.pluginAPI.lifecycle.ready();\n",
      'utf8'
    );
    await fs.writeFile(
      path.join(outDir, 'worker.html'),
      '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\'; img-src \'self\' data:"></head><body><script type="module" src="./worker-bootstrap.js"></script></body></html>\n',
      'utf8'
    );
  }
  await copyProductionManifest(options.manifestPath, outDir, {
    ui: hasUi ? 'dist/index.html' : undefined,
    worker: pooled ? 'dist/worker.js' : workerPath ? 'dist/worker.html' : undefined,
  });
  return { exitCode: 0, outDir };
}

async function exists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
