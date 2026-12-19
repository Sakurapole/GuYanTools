import { describe, expect, it } from 'vitest';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import type { PluginManifest } from '@/contracts/plugin_host';
import { FileGrantService } from './file_grant_service';
import { PluginProcessService } from './process_service';

function manifest(): PluginManifest {
  return {
    schemaVersion: '1.1',
    id: 'guyantools.process-test',
    name: 'process-test',
    displayName: 'Process Test',
    version: '1.0.0',
    description: 'test',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: ['process.execute'],
    capabilities: [],
    contributes: {},
    bundledProcesses: {
      ncmdump: { platforms: { 'win32-x64': 'bin/tool.exe' }, sha256: {}, flags: [] },
    },
  };
}

describe('PluginProcessService', () => {
  it('rejects an undeclared executable before touching the package', async () => {
    const service = new PluginProcessService(new FileGrantService(), () => ({
      manifest: manifest(),
      packageRoot: 'C:/missing',
    }));
    await expect(
      service.run('guyantools.process-test', {
        executableId: 'other',
        args: [],
      })
    ).rejects.toThrow('PLUGIN_PROCESS_UNAVAILABLE');
  });

  it('reports an unconfigured external executable without failing the plugin page', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-process-config-'));
    try {
      const service = new PluginProcessService(
        new FileGrantService(),
        () => ({
          manifest: {
            ...manifest(),
            bundledProcesses: { ncmdump: { external: true, platforms: {}, sha256: {}, flags: [] } },
          },
          packageRoot: root,
        }),
        undefined,
        path.join(root, 'process.json'),
        async () => null
      );
      await expect(service.getStatus('guyantools.process-test', 'ncmdump')).resolves.toEqual({
        configured: false,
        available: false,
      });
    } finally {
      await fs.remove(root);
    }
  });

  it('runs only the declared package executable on Windows', async () => {
    if (process.platform !== 'win32') return;
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-process-'));
    try {
      await fs.ensureDir(path.join(root, 'bin'));
      await fs.copyFile(process.env.ComSpec!, path.join(root, 'bin', 'tool.exe'));
      const service = new PluginProcessService(new FileGrantService(), () => ({
        manifest: manifest(),
        packageRoot: root,
      }));
      const result = await service.run('guyantools.process-test', {
        executableId: 'ncmdump',
        args: ['/c', 'echo', 'ncmdump-test'],
      });
      expect(result.exitCode).toBe(0);
      expect(result.stdout.toLowerCase()).toContain('ncmdump-test');
    } finally {
      await fs.remove(root);
    }
  });
});
