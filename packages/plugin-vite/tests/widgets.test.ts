import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  buildGuYanPlugin,
  defineGuYanPluginConfig,
  validateProductionManifest,
  validatePooledPackage,
} from '../src';

const widget = {
  id: 'player',
  title: 'Player',
  render: 'remote',
  target: 'home',
  remoteUiVersion: 1,
  entry: 'dist/widgets/player.js',
};
const manifest = {
  id: 'demo',
  runtime: 'worker',
  entry: { worker: 'dist/worker.html' },
  permissions: ['ui.contribute'],
  contributes: { widgets: [widget] },
};

it('requires a sandboxed worker, home permission and a supported remote module', () => {
  validateProductionManifest(manifest);
  for (const change of [
    { runtime: 'ui' },
    { workerRuntime: 'node' },
    { entry: {} },
    { permissions: [] },
    { entry: { worker: 'dist/worker.js' } },
    ...[
      { entry: 'a.html' },
      { entry: '../player.js' },
      { actions: [] },
      { remoteUiVersion: 2 },
    ].map((change) => ({ contributes: { widgets: [{ ...widget, ...change }] } })),
  ])
    expect(() => validateProductionManifest({ ...manifest, ...change })).toThrow(/PLUGIN_/);
});

it('preserves named outputs, lazy imports, shared chunks and assets for a worker-only plugin', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-remote-'));
  const options = {
    framework: 'vue' as const,
    uiEntry: path.join(root, 'index.html'),
    workerEntry: path.join(root, 'worker.ts'),
    manifestPath: path.join(root, 'guyantools.plugin.json'),
    widgetEntries: { player: 'card.ts' },
  };
  try {
    await fs.writeFile(options.manifestPath, JSON.stringify(manifest));
    expect(() => defineGuYanPluginConfig(options)).toThrow(/MISSING.*widgets.player/);
    expect(() =>
      defineGuYanPluginConfig({ ...options, widgetEntries: { player: '../card.ts' } })
    ).toThrow(/INVALID.*widgets.player/);
    await fs.writeFile(
      options.workerEntry,
      'import { shared } from "./shared"; console.log(shared); window.load = () => import("./card");'
    );
    await fs.writeFile(path.join(root, 'shared.ts'), 'export const shared = Math.random();');
    await fs.writeFile(path.join(root, 'cover.png'), Buffer.alloc(8192));
    await fs.writeFile(
      path.join(root, 'card.ts'),
      [
        'import { shared } from "./shared";',
        'import cover from "./cover.png";',
        'export const css = ".card { color: red }";',
        'export default { shared, cover };',
      ].join('\n')
    );
    const { outDir } = await buildGuYanPlugin(options);
    const worker = await fs.readFile(path.join(outDir, 'worker.js'), 'utf8');
    expect(worker).toContain('widgets/player.js');
    const card = await fs.readFile(path.join(outDir, 'widgets/player.js'), 'utf8');
    expect(card).toContain('css');
    expect(card).toContain('default');
    const assets = await fs.readdir(path.join(outDir, 'assets'));
    for (const extension of ['.png', '.js']) {
      const file = assets.find((name) => name.endsWith(extension) && card.includes(name));
      expect(file).toBeTruthy();
      expect(card).toContain('../assets/' + file);
    }
    const built = JSON.parse(
      await fs.readFile(path.join(outDir, 'guyantools.plugin.json'), 'utf8')
    );
    expect(built).toEqual(manifest);
    const html = path.join(root, 'worker.html');
    await fs.writeFile(
      html,
      '<title>custom worker</title><script type="module" src="./worker.ts"></script>'
    );
    await fs.writeFile(
      path.join(root, 'vite.config.mjs'),
      'export default ' +
        JSON.stringify({
          build: { rollupOptions: { input: { playback: html } } },
        })
    );
    const htmlOptions = { ...options, workerEntry: undefined };
    await buildGuYanPlugin(htmlOptions);
    expect(await fs.readFile(path.join(outDir, 'worker.html'), 'utf8')).toContain('custom worker');
    await fs.writeFile(options.workerEntry, 'console.log("no widget registered");');
    await expect(buildGuYanPlugin(htmlOptions)).rejects.toThrow(/missing lazy worker import/);
    await fs.unlink(path.join(root, 'vite.config.mjs'));
    await expect(buildGuYanPlugin(options)).rejects.toThrow(/missing lazy worker import/);
    await fs.writeFile(path.join(root, 'card.ts'), 'export const css = "";');
    await expect(buildGuYanPlugin(options)).rejects.toThrow(/requires a default export/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

const pooled = {
  ...manifest,
  schemaVersion: '1.1',
  runtime: 'hybrid',
  workerRuntime: 'pooled',
  executionApiVersion: 1,
  hostVersionRange: '>=1.2.0',
  entry: { worker: 'dist/worker.js' },
  contributes: { ...manifest.contributes, pages: [{ id: 'main', title: 'Player' }] },
};

it('validates the negotiated protocol even without a widgets block, preserving legacy dashboard HTML', async () => {
  validateProductionManifest(pooled);
  validateProductionManifest({
    ...pooled,
    runtime: 'worker',
    contributes: { pages: pooled.contributes.pages },
  });
  validateProductionManifest(
    JSON.parse(
      await fs.readFile(
        new URL('../../../examples/remote-dashboard/guyantools.plugin.json', import.meta.url),
        'utf8'
      )
    )
  );
  for (const change of [
    { executionApiVersion: 2 },
    { hostVersionRange: '>=1.1.0' },
    { schemaVersion: '1.0' },
    { workerRuntime: 'browser' },
    { workerRuntime: undefined },
    { entry: { worker: 'dist/worker.html' } },
    { entry: { worker: 'dist/worker.js', ui: 'dist/index.html' } },
  ])
    expect(() =>
      validateProductionManifest({ ...pooled, contributes: undefined, ...change })
    ).toThrow(/PLUGIN_/);
});

it('inlines pooled widget imports, preserves asset IDs and checks map and content without executing JS', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-module-'));
  const manifestPath = path.join(root, 'guyantools.plugin.json');
  const worker = path.join(root, 'src/worker.ts');
  const card = path.join(root, 'widgets/player.ts');
  const options = { framework: 'vue' as const, manifestPath };
  try {
    await fs.mkdir(path.dirname(worker));
    await fs.mkdir(path.dirname(card));
    await fs.writeFile(manifestPath, JSON.stringify(pooled));
    await fs.writeFile(
      worker,
      `throw new Error('must never execute');
      export async function activate() { return (await import('../widgets/player')).default; }`
    );
    await fs.writeFile(card, `import song from './song.ogg?no-inline'; export default { song };`);
    await fs.writeFile(path.join(root, 'widgets/song.ogg'), 'song');
    const { outDir } = await buildGuYanPlugin(options);
    const code = await fs.readFile(path.join(outDir, 'worker.js'), 'utf8');
    expect(code).toContain('asset:dist/assets/song-');
    expect(code).not.toMatch(/import\s*\(|import\.meta|__vitePreload/);
    expect((await fs.readdir(outDir)).sort()).toEqual([
      'assets',
      'guyantools.plugin.json',
      'worker.bundle.json',
      'worker.js',
    ]);
    await expect(validatePooledPackage(root, undefined)).rejects.toThrow('module map');
    const widgets = [
      {
        ...widget,
        render: 'remote' as const,
        target: 'home' as const,
        remoteUiVersion: 1 as const,
      },
    ];
    await validatePooledPackage(root, widgets);
    const [song] = await fs.readdir(path.join(outDir, 'assets'));
    await fs.writeFile(path.join(outDir, 'assets', song), 'tampered');
    await expect(validatePooledPackage(root, widgets)).rejects.toThrow('SHA-256 mismatch');
    await fs.writeFile(
      manifestPath,
      JSON.stringify({
        ...pooled,
        contributes: { widgets: [{ ...widget, entry: 'dist/worker.js' }] },
      })
    );
    await buildGuYanPlugin(options);
    await fs.writeFile(worker, 'export function activate() {}');
    await expect(buildGuYanPlugin(options)).rejects.toThrow('missing lazy worker import');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('diagnoses browser dependencies, missing permissions, wrong exports and unresolved imports', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyan-worker-'));
  const manifestPath = path.join(root, 'guyantools.plugin.json');
  const workerEntry = path.join(root, 'worker.ts');
  try {
    await fs.writeFile(manifestPath, JSON.stringify({ ...pooled, contributes: {} }));
    for (const [code, reason] of [
      ['export default function worker() {}', 'activate'],
      ['export function activate() { window.pluginAPI.lifecycle.ready() }', 'window.pluginAPI'],
      ['export function activate() { return new Audio() }', 'new Audio'],
      ['export function activate(api) { return api.media.createPlayer({}) }', 'media.playback'],
      ['export function activate(url) { return import(/* @vite-ignore */ url) }', 'self-contained'],
      ['export function activate() { return import.meta.url }', 'import.meta.url'],
    ]) {
      await fs.writeFile(workerEntry, code);
      await expect(
        buildGuYanPlugin({ framework: 'vue', manifestPath, workerEntry })
      ).rejects.toThrow(reason);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
