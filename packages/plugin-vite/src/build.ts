import path from 'node:path';
import { build as viteBuild, type InlineConfig } from 'vite';
import { defineGuYanPluginConfig, type GuYanPluginViteOptions } from './config';
import { copyProductionManifest } from './manifest';

export async function buildGuYanPlugin(
  options: GuYanPluginViteOptions
): Promise<{ exitCode: number; outDir: string }> {
  const manifestPath = path.resolve(options.manifestPath ?? 'guyantools.plugin.json');
  const outDir = path.resolve(options.outDir ?? path.join(path.dirname(manifestPath), 'dist'));
  const config = defineGuYanPluginConfig({ ...options, manifestPath, outDir });
  await viteBuild(config as InlineConfig);
  await copyProductionManifest(manifestPath, outDir);
  return { exitCode: 0, outDir };
}
