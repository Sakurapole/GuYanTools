import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopRoot = path.resolve(__dirname, '..');

const configMap = {
  main: 'vite.main.config.mts',
  'sync-worker': 'vite.sync-worker.config.mts',
  'plugin-worker': 'vite.plugin-worker.config.mts',
  preload: 'vite.preload.config.mts',
  'preload-splash': 'vite.preload-splash.config.mts',
  'preload-recording': 'vite.preload-recording.config.mts',
  'preload-desktop-widget': 'vite.preload-desktop-widget.config.mts',
  'preload-plugin': 'vite.preload-plugin.config.mts',
  renderer: 'vite.renderer.config.mts',
};

const target = process.argv[2];
if (!Object.hasOwn(configMap, target)) {
  console.error(`Unknown Vite build target: ${target ?? '<missing>'}`);
  process.exit(1);
}

process.env.BUILDER_ELECTRON = 'true';

await build({
  configFile: path.join(desktopRoot, configMap[target]),
  // Each release target owns its output. Stale Forge chunks must never enter the installer.
  ...(process.argv.includes('--stage')
    ? { build: { outDir: path.join(desktopRoot, '.vite/package', target), emptyOutDir: true } }
    : {}),
});
