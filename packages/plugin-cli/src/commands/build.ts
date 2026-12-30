import fs from 'node:fs/promises';
import path from 'node:path';
import { buildGuYanPlugin } from '@guyantools/plugin-vite';
import { validatePlugin } from './validate.js';
import { buildNativePlugin } from './native_cargo.js';
import { isNativeManifest } from './native.js';

export async function buildPlugin(rootPath = process.cwd(), dev = false) {
  const raw = JSON.parse(
    await fs.readFile(path.join(rootPath, 'guyantools.plugin.json'), 'utf8')
  ) as Record<string, unknown>;
  if (isNativeManifest(raw)) return buildNativePlugin(rootPath, { release: false });
  const manifest = await validatePlugin(rootPath, { checkEntryFiles: false });
  const react = await exists(path.join(rootPath, 'src/ui/main.tsx'));
  return buildGuYanPlugin({
    dev,
    framework: react ? 'react' : 'vue',
    manifestPath: path.join(rootPath, 'guyantools.plugin.json'),
    outDir: path.join(rootPath, 'dist'),
  }).then((result) => ({ ...result, manifest }));
}

async function exists(filePath: string) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}
