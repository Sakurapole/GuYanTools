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
    const pattern = new RegExp(item.properties.entry.pattern);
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

it('rejects downgrade attempts before dev, build, test, validate, doctor and pack', async () => {
  const parent = await fs.mkdtemp(path.join(process.cwd(), '.guyantools-widget-'));
  try {
    const root = await createPlugin('demo', 'vue', parent);
    const manifest = await validatePlugin(root, { checkEntryFiles: false });
    const { devPlugin, buildPlugin, testPlugin } = await import('../src/index');
    for (const change of [
      { workerRuntime: undefined, executionApiVersion: undefined },
      {
        runtime: 'hybrid',
        workerRuntime: undefined,
        executionApiVersion: undefined,
        entry: { ui: 'dist/index.html', worker: 'dist/worker.html' },
      },
      { workerRuntime: 'browser' },
      { runtime: 'ui' },
      { runtime: 'hybrid' },
      { entry: { worker: 'dist/worker.html' } },
      { entry: { ...manifest.entry, ui: 'dist/index.html' } },
      { contributes: { knowledgeEditors: [{ id: 'legacy', iframe: 'editor.html' }] } },
      { contributes: { pages: [{ id: 'main', title: 'Main', iframe: 'page.html' }] } },
    ]) {
      await fs.writeFile(
        path.join(root, 'guyantools.plugin.json'),
        JSON.stringify({ ...manifest, ...change })
      );
      for (const check of [validatePlugin, buildPlugin, doctor, testPlugin, packPlugin])
        await expect(check(root)).rejects.toThrow(/PLUGIN_/);
      await expect(
        devPlugin({
          rootPath: root,
          command: process.execPath,
          commandArgs: ['-e', 'process.exit(1)'],
        })
      ).rejects.toThrow(/PLUGIN_(?!DEV_SERVER)/);
    }
    expect(await fs.readdir(root)).not.toContain('dist');
    expect(await fs.readdir(root)).not.toContain('.guyantools');
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});
