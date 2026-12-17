import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { createPlugin, doctor, packPlugin, validatePlugin } from '../src/index';
import { createCatalogEntry } from '../src/publish/catalog_entry';

it('creates a pooled Vue counter and packages one module with no HTML UI', async () => {
  const parent = await fs.mkdtemp(path.join(process.cwd(), '.guyantools-widget-'));
  try {
    await expect(createPlugin('demo', 'react', parent, { remoteWidget: true })).rejects.toThrow(
      'requires Vue'
    );
    const root = await createPlugin('demo', 'vue', parent, { remoteWidget: true });
    const typecheck = createRequire(import.meta.url).resolve('vue-tsc/bin/vue-tsc.js');
    execFileSync(process.execPath, [typecheck, '--noEmit'], { cwd: root, stdio: 'inherit' });
    const manifest = await validatePlugin(root, { checkEntryFiles: false });
    const [remote] = manifest.contributes.widgets;
    expect(remote).toMatchObject({
      id: 'counter',
      render: 'remote',
      target: 'home',
      remoteUiVersion: 1,
    });
    expect(await fs.readFile(path.join(root, 'src/worker.ts'), 'utf8')).toContain(
      "counter: () => import('../widgets/counter')"
    );
    const schema = JSON.parse(await fs.readFile(path.join(root, manifest.$schema), 'utf8'));
    const item = schema.properties.contributes.properties.widgets.items;
    expect(item.properties.render.enum).toContain('remote');
    const pattern = new RegExp(item.properties.entry.oneOf[1].pattern);
    expect(pattern.test(remote.entry)).toBe(true);
    for (const entry of [
      '../a.js',
      'a/../b.js',
      'a//b.js',
      '/dist/a.js',
      'https://x/a.js',
      'a.html',
    ])
      expect(pattern.test(entry)).toBe(false);
    const save = () =>
      fs.writeFile(path.join(root, 'guyantools.plugin.json'), JSON.stringify(manifest));
    for (const change of [
      { actions: [] },
      { entry: 'a.html' },
      { remoteUiVersion: 0 },
      { render: 'unsupported' },
      { target: 'sidebar' },
      { target: 'unknown' },
    ]) {
      manifest.contributes.widgets = [{ ...remote, ...change }];
      await save();
      await expect(doctor(root, undefined, true)).rejects.toThrow('widgets.counter');
    }
    manifest.contributes.widgets = [remote, { id: remote.id, title: 'Collision' }];
    await save();
    await expect(doctor(root, undefined, true)).rejects.toThrow(/widgets.counter.*duplicate id/);
    manifest.contributes.widgets = [remote];
    await save();
    expect(manifest).toMatchObject({
      runtime: 'worker',
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      hostVersionRange: '>=1.2.0',
      entry: { worker: 'dist/worker.js' },
    });
    expect(manifest.entry.ui).toBeUndefined();
    expect(manifest.activationEvents).toBeUndefined();
    expect(schema.properties.permissions.items.enum).toContain('media.playback');
    expect((await fs.readdir(root)).filter((file) => file.endsWith('.html'))).toEqual([]);
    expect((await doctor(root, '1.1.0', true)).errors).toContain(
      'hostVersionRange incompatible with 1.1.0'
    );
    const { archive } = await packPlugin(root);
    const extracted = path.join(parent, 'package');
    await fs.mkdir(extracted);
    execFileSync('tar', ['-xf', archive, '-C', extracted]);
    const built = await validatePlugin(extracted);
    expect(
      createCatalogEntry(built, 'https://example.com/demo', 'v0.1.0', 'abc1234')
    ).toMatchObject({
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      hostVersionRange: '>=1.2.0',
    });
    const dist = path.join(extracted, 'dist');
    expect((await fs.readdir(dist)).sort()).toEqual([
      'guyantools.plugin.json',
      'worker.bundle.json',
      'worker.js',
    ]);
    const worker = await fs.readFile(path.join(dist, 'worker.js'), 'utf8');
    expect(worker).not.toMatch(/import\s*\(|import\.meta\.url|window\.pluginAPI/);
    expect((await doctor(extracted)).remoteWidgets).toEqual([
      { id: 'counter', entry: remote.entry, remoteUiVersion: 1 },
    ]);
    // A data URL, like a Blob, has no usable relative base. Exercise the generated
    // module without Node globals, separate from non-executing package validation.
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import { readFileSync } from 'node:fs';
      import assert from 'node:assert/strict';
      const code = readFileSync('dist/worker.js').toString('base64');
      globalThis.process = undefined;
      const { activate } = await import('data:text/javascript;base64,' + code);
      const controller = new AbortController();
      let ready = 0, subscriptions = 0;
      const subscribe = () => { subscriptions++; return () => subscriptions--; };
      await activate({
        remoteUI: { onMessage: subscribe }, ui: { onThemeChanged: subscribe },
        i18n: { onLocaleChanged: subscribe }, lifecycle: { ready: async () => ready++ },
      }, {}, controller.signal);
      assert.equal(ready, 1);
      assert.ok(subscriptions > 0);
      controller.abort();
      assert.equal(subscriptions, 0);
    `,
      ],
      { cwd: extracted }
    );
    await fs.appendFile(path.join(dist, 'worker.js'), '// modified');
    await expect(validatePlugin(extracted)).rejects.toThrow('SHA-256 mismatch');
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
}, 20000);

it('retains legacy HTML workers with separate remote and custom card files', async () => {
  const parent = await fs.mkdtemp(path.join(process.cwd(), '.guyantools-widget-'));
  try {
    const root = await createPlugin('demo', 'vue', parent);
    const manifest = await validatePlugin(root, { checkEntryFiles: false });
    const remote = {
      id: 'counter',
      title: 'Counter',
      target: 'home',
      render: 'remote',
      remoteUiVersion: 1,
      entry: 'dist/widgets/counter.js',
    };
    const save = () =>
      fs.writeFile(path.join(root, 'guyantools.plugin.json'), JSON.stringify(manifest));
    manifest.hostVersionRange = '>=1.1.0';
    await fs.mkdir(path.join(root, 'widgets'));
    await fs.writeFile(
      path.join(root, 'widgets/counter.ts'),
      "export default {}; export const css = '.counter {}';"
    );
    await fs.writeFile(
      path.join(root, 'src/worker.ts'),
      "window.load = () => import('../widgets/counter');"
    );
    manifest.contributes.widgets = [
      remote,
      { id: 'stats', title: 'Stats' },
      { id: 'html', title: 'HTML', render: 'custom', entry: 'dist/card.html' },
    ];
    for (const [change, error] of [
      [{ runtime: 'ui' }, /PLUGIN_RUNTIME_INVALID/],
      [{ entry: { ui: 'dist/index.html' } }, /entry.worker/],
      [{ entry: { worker: 'dist/worker.html' } }, /entry.ui/],
      [{ permissions: [] }, /ui.contribute/],
    ] as const) {
      await fs.writeFile(
        path.join(root, 'guyantools.plugin.json'),
        JSON.stringify({ ...manifest, ...change })
      );
      await expect(doctor(root, undefined, true)).rejects.toThrow(error);
    }
    const range = manifest.hostVersionRange;
    manifest.hostVersionRange = '>=1.0.0';
    await save();
    expect((await doctor(root, undefined, true)).warnings.join(' ')).toContain(
      'minimum tested host'
    );
    manifest.hostVersionRange = range;
    await save();
    await fs.mkdir(path.join(root, 'public'));
    await fs.writeFile(path.join(root, 'public/card.html'), '<html></html>');
    const source = await doctor(root, undefined, true);
    expect(source.errors).toEqual([]);
    expect(source.remoteWidgets).toEqual([
      { id: 'counter', entry: remote.entry, remoteUiVersion: 1 },
    ]);
    expect((await doctor(root, '1.0.0', true)).errors).toContain(
      'hostVersionRange incompatible with 1.0.0'
    );
    const { archive } = await packPlugin(root);
    const extracted = path.join(parent, 'package');
    await fs.mkdir(extracted);
    execFileSync('tar', ['-xf', archive, '-C', extracted]);
    expect((await doctor(extracted)).widgets).toBe(3);
    const built = await validatePlugin(extracted);
    expect(built.contributes.widgets).toEqual(manifest.contributes.widgets);
    expect(
      createCatalogEntry(built, 'https://example.com/demo', 'v0.1.0', 'abc1234')
    ).toMatchObject({ permissions: manifest.permissions, hostVersionRange: '>=1.1.0' });
    const worker = await fs.readFile(path.join(extracted, 'dist/worker.js'), 'utf8');
    expect(worker).toContain('widgets/counter.js');
    const card = path.join(extracted, remote.entry);
    expect(await fs.readFile(card, 'utf8')).toContain('css');
    await fs.unlink(card);
    await expect(doctor(extracted)).rejects.toThrow(/ENTRY_MISSING.*widgets.counter/);
    await fs.mkdir(card);
    await expect(validatePlugin(extracted)).rejects.toThrow(/widgets.counter.*file/);
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
}, 20000);
