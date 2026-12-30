import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { build } from 'esbuild';
import { buildGuYanPlugin } from '../../packages/plugin-vite/dist/index.js';
import { validatePlugin } from '../../packages/plugin-cli/dist/index.js';

const root = import.meta.dirname;
const input = path.resolve(process.argv[2] || process.env.LINEA_ROOT || 'E:/MakePicAndEffects');
const source = path.join(input, 'src');
const local = path.join(root, 'src');
const output = path.join(root, 'dist/v2');
const dir = path.join(output, 'plugin');
const splash = path.join(dir, 'splash');
const assetFiles = ['rain.mp4', 'espejo.png', 'rain.webp', 'espejo.webp'];
await mkdir(output, { recursive: true });
await mkdir(splash, { recursive: true });
const manifestPath = path.join(dir, 'guyantools.plugin.json');
await copyFile(path.join(root, 'guyantools.plugin.template.json'), manifestPath);
await copyFile(path.join(source, 'intro.d.ts'), path.join(root, 'dist/intro.d.ts'));

// Let the standard pooled builder hash every media file into worker.bundle.json.
// Use an isolated public directory so no editor document or legacy JS can be included.
const staging = await mkdtemp(path.join(output, 'stage-'));
try {
  const manifest = path.join(staging, 'guyantools.plugin.json');
  await copyFile(manifestPath, manifest);
  const assets = path.join(staging, 'public/assets');
  await mkdir(assets, { recursive: true });
  for (const file of assetFiles)
    await copyFile(path.join(input, 'public/media', file), path.join(assets, file));
  await buildGuYanPlugin({
    manifestPath: manifest,
    framework: 'vue',
    workerEntry: path.join(local, 'worker.ts'),
  });
  const dist = path.join(dir, 'dist');
  await mkdir(path.join(dist, 'assets'), { recursive: true });
  for (const file of [
    'worker.js',
    'worker.bundle.json',
    ...assetFiles.map((name) => 'assets/' + name),
  ])
    await copyFile(path.join(staging, 'dist', file), path.join(dist, file));
} finally {
  if (path.dirname(staging) === output && path.basename(staging).startsWith('stage-'))
    await rm(staging, { recursive: true, force: true });
}

await copyFile(path.join(input, 'public/mark.svg'), path.join(splash, 'mark.svg'));
await copyFile(path.join(local, 'player.css'), path.join(splash, 'player.css'));
await build({
  bundle: true,
  minify: true,
  charset: 'utf8',
  target: 'es2022',
  format: 'iife',
  alias: {
    linea: path.join(source, 'intro.js'),
    'linea-display': path.join(source, 'display.js'),
  },
  entryPoints: [path.join(local, 'player.ts')],
  outfile: path.join(splash, 'player.js'),
});

// file: previews cannot read sibling media into a canvas. Keep only the tiny poster
// in the package. The full offline movie is a separate, single-file preview.
const markup = await readFile(path.join(local, 'index.html'), 'utf8');
const withMedia = async (file, type) => {
  const data = await readFile(path.join(dir, 'dist/assets', file), 'base64');
  return markup.replace(
    '</head>',
    '<template id="offline" data-type="' + type + '">' + data + '</template></head>'
  );
};
await writeFile(path.join(splash, 'index.html'), await withMedia('rain.webp', 'image'));
const player = (await readFile(path.join(splash, 'player.js'), 'utf8'))
  .replace(/<\/script/gi, '<\\/script')
  .replaceAll('\r\n', '\n');
const css = await readFile(path.join(splash, 'player.css'), 'utf8');
const digest = createHash('sha256').update(player).digest('base64');
const preview = (await withMedia('rain.mp4', 'video'))
  .replace("script-src 'self'", "script-src 'sha256-" + digest + "'")
  .replace('<link rel="icon" href="./mark.svg" />', '')
  .replace('<link rel="stylesheet" href="player.css" />', () => '<style>' + css + '</style>')
  .replace('<script defer src="player.js"></script>', '')
  .replace('</body>', () => '<script>' + player + '</script></body>');
await writeFile(path.join(output, 'preview.html'), preview);
await writeFile(
  path.join(dir, 'THIRD_PARTY_NOTICES.md'),
  '本地示例来自用户提供的映线工程。静图 Espejo，动态壁纸《雨下 / 夏》（工坊 3501523894），原画木子森森森MORI，动效 bai22331。请勿未经授权再分发。\n'
);
const plugin = await validatePlugin(dir);
const zip = path.join(output, 'linea-splash.zip');
const entries = ['guyantools.plugin.json', 'THIRD_PARTY_NOTICES.md', 'dist', 'splash'];
const allowed = ['index.html', 'player.js', 'player.css', 'mark.svg'].sort();
if ((await readdir(splash)).sort().join() !== allowed.join())
  throw new Error('启动页目录包含额外文件，请检查构建目录。');
if (process.platform === 'win32') {
  execFileSync(
    path.join(process.env.SystemRoot, 'System32/tar.exe'),
    ['--format', 'zip', '-cf', zip, ...entries],
    { cwd: dir, windowsHide: true }
  );
} else {
  const archive = execFileSync('zip', ['-qr', '-', ...entries], {
    cwd: dir,
    maxBuffer: 64 * 1024 * 1024,
  });
  await writeFile(zip, archive);
}
console.log(plugin.id, dir, zip);
