import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { buildGuYanPlugin, defineGuYanPluginConfig, validatePooledPackage } from '../src';

it.each(['vue', 'react'] as const)(
  'builds a single %s worker and never synthesizes HTML',
  async (framework) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-worker-'));
    const manifestPath = path.join(root, 'guyantools.plugin.json');
    const options = { framework, manifestPath };
    try {
      expect(() => defineGuYanPluginConfig(options)).toThrow('MANIFEST_MISSING');
      await fs.mkdir(path.join(root, 'src'));
      await fs.writeFile(
        path.join(root, 'src/worker.ts'),
        'export async function activate(api) {await api.lifecycle.ready();}'
      );
      const manifest = {
        id: 'fixture',
        schemaVersion: '1.1',
        version: '1.0.0',
        hostVersionRange: '>=1.2.0',
        runtime: 'worker',
        workerRuntime: 'pooled',
        executionApiVersion: 1,
        trustLevel: 'sandboxed',
        entry: { worker: 'dist/worker.js' },
        permissions: [],
        capabilities: [],
      };
      await fs.writeFile(
        manifestPath,
        JSON.stringify({ ...manifest, workerRuntime: undefined, executionApiVersion: undefined })
      );
      await expect(buildGuYanPlugin(options)).rejects.toThrow('PLUGIN_RUNTIME');
      await fs.writeFile(manifestPath, JSON.stringify(manifest));
      expect(() => defineGuYanPluginConfig({ ...options, workerEntry: 'worker.html' })).toThrow(
        'PLUGIN_ENTRY_INVALID'
      );
      const { outDir } = await buildGuYanPlugin(options);
      expect((await fs.readdir(outDir)).sort()).toEqual([
        'guyantools.plugin.json',
        'worker.bundle.json',
        'worker.js',
      ]);
      expect(
        JSON.parse(await fs.readFile(path.join(outDir, 'guyantools.plugin.json'), 'utf8'))
      ).toEqual(manifest);
      await validatePooledPackage(root, undefined);
      await fs.writeFile(path.join(outDir, 'worker.html'), '<html/>');
      await expect(validatePooledPackage(root, undefined)).rejects.toThrow('HTML');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
