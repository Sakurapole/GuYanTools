import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { buildGuYanPlugin, validatePooledPackage } from '../../packages/plugin-vite/dist/index.js';

const root = import.meta.dirname;
const scenes = [
  ['prism', '棱镜回声', '玻璃带随光线转动，折射出冰蓝与淡紫色散。'],
  ['ink', '云水行舟', '雾从青山间散开，飞鸟和小舟掠过水面。'],
  ['velocity', '霓虹疾驰', '穿过夜幕下的城市，沿着青蓝与绯红光轨加速。'],
  ['eclipse', '日冕初明', '金色日冕绕过月影，光芒从环的边缘升起。'],
  ['coast', '像素晚风', '落日映着海面，列车驶过海岸高架桥。'],
  ['abyss', '深海浮光', '水母在深海光束中舒展，触须随水流摆动。'],
];
const template = await readFile(path.join(root, 'src/splash.html'), 'utf8');
const requested = process.argv.slice(2);
for (const key of requested) {
  if (!scenes.some(([name]) => name === key)) throw new Error('Unknown splash ' + key);
}

for (const [key, title, description] of scenes) {
  if (requested.length && !requested.includes(key)) continue;
  const dir = path.join(root, 'dist', key);
  const art = path.join(dir, 'splash');
  await mkdir(art, { recursive: true });
  const id = 'org.example.splash-' + key;
  const manifest = {
    schemaVersion: '1.1',
    id,
    name: 'splash-' + key,
    displayName: '启动动画 · ' + title,
    version: '1.0.0',
    description,
    pluginApiVersion: '1.0.0',
    uiApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: ['ui.contribute'],
    capabilities: [],
    contributes: {
      splashAnimations: [{ id: id + '.main', title, description, entry: 'splash/index.html' }],
    },
  };
  const manifestPath = path.join(dir, 'guyantools.plugin.json');
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  // The host resolves the HTML from the package root. The pooled worker's dist must stay HTML-free.
  await buildGuYanPlugin({
    manifestPath,
    framework: 'vue',
    workerEntry: path.join(root, 'src/worker.ts'),
  });
  await validatePooledPackage(dir);
  await build({
    entryPoints: {
      splash: path.join(root, 'src/main.ts'),
      style: path.join(root, 'src/style.css'),
    },
    loader: { '.png': 'dataurl' },
    alias: { 'splash-scene': path.join(root, 'src/scenes/' + key + '.ts') },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120',
    minify: true,
    legalComments: 'eof',
    outdir: art,
  });
  await Promise.all([
    writeFile(path.join(art, 'index.html'), template.replaceAll('{{scene}}', key)),
    copyFile(
      path.join(root, '../../desktop/src/assets/icons/icon_256.png'),
      path.join(art, 'gy.png')
    ),
    copyFile(
      path.join(root, '../../node_modules/pixi.js/LICENSE'),
      path.join(dir, 'PIXIJSLicense.txt')
    ),
  ]);
}

if (!requested.length) {
  const gallery = await readFile(path.join(root, 'src/preview.html'), 'utf8');
  const buttons = scenes.map(
    ([key, title, description], i) =>
      `<button value="${key}" data-caption="${description}"><b>${'ABCDEF'[i]}</b>${title}</button>`
  );
  await writeFile(
    path.join(root, 'dist/index.html'),
    gallery.replace('{{buttons}}', buttons.join('\n'))
  );
}
