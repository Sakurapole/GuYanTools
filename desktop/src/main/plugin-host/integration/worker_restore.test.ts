import path from 'node:path';
import os from 'node:os';
import fs from 'fs-extra';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { dbManager } from '@/core/database';
import { PluginHost } from '../index';
import { BuiltinNativePlugins } from '../builtin_native_plugins';
import { PluginManifestResolver } from '../manifest_resolver';

const { app, startWorker, items } = vi.hoisted(() => ({
  items: {} as Record<string, { openWindowOnStartup: unknown }>,
  app: { getPath: () => 'test-user-data', getAppPath: vi.fn<() => string>() },
  startWorker: vi.fn<(record: InstalledPluginRecord) => Promise<void>>(),
}));

vi.mock('electron', () => ({ app, BrowserWindow: class {} }));
vi.mock('../../native-runtime/supervisor', () => ({
  spawnNativeRuntimeProcess: async () => ({
    send: vi.fn(),
    kill: vi.fn(),
    onExit: () => vi.fn(),
    onMessage: () => vi.fn(),
  }),
}));
vi.mock('../../../core/plugin_core/plugin_manager', () => ({ default: class {} }));
vi.mock('../../app-config/manager', () => ({
  appConfigManager: {
    getCachedConfig: () => ({ plugins: { items }, appearance: { theme: 'light' } }),
  },
}));
vi.mock('../host_services', () => ({
  HostServiceRegistry: class {
    capabilities = { register: vi.fn(), list: (): unknown[] => [] };
    commandRouter = { register: vi.fn() };
    android = { stopSessionsForOwner: vi.fn() };
    resetPluginQuota = vi.fn();
  },
}));
vi.mock('../runtime_router', () => ({
  PluginRuntimeRouter: class {
    configureExecutions = vi.fn();
    startWorker = startWorker;
    suspendWorker = vi.fn().mockResolvedValue(undefined);
    stopWorker = vi.fn().mockResolvedValue(undefined);
  },
}));

describe('Hello Plugin after restarting the host', () => {
  let root: string;
  let demo: string;
  let installed: InstalledPluginRecord;

  beforeEach(async () => {
    vi.clearAllMocks();
    for (const id of Object.keys(items)) delete items[id];
    await dbManager.initializeInMemory();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-demo-'));
    app.getAppPath.mockReturnValue(root);
    demo = path.join(root, 'resources', 'plugin-development-demo');
    await fs.copy(
      path.resolve(__dirname, '../../../../../examples/hello-plugin/guyantools.plugin.json'),
      path.join(demo, 'guyantools.plugin.json')
    );
    await fs.ensureFile(path.join(demo, 'dist/index.html'));
    await fs.writeFile(path.join(demo, 'dist/worker.js'), 'export function activate(){}');
    const first = new PluginHost();
    const prepared = await first.prepareDevelopmentDemo();
    installed = await first.approvePermissions(prepared.manifest.id, ['commands.execute']);
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  async function restartWithLegacyPaths(enabled: boolean) {
    await dbManager.getDatabase().upsertPlugin(
      JSON.stringify({
        ...installed,
        enabled,
        status: enabled ? 'enabled' : 'disabled',
        resolvedEntryPaths: { ui: installed.resolvedEntryPaths.ui },
      })
    );
    const host = new PluginHost();
    await host['registry'].initialize();
    await host['restoreEnabledPlugins']();
    return host;
  }

  it.each([true, false])(
    'refreshes stale same-version demo declarations before activation (enabled=%s)',
    async (enabled) => {
      const id = installed.manifest.id;
      installed.manifest.contributes.commands = installed.manifest.contributes.commands!.filter(
        (c) => c.id === id + '.greet'
      );
      installed.manifest.permissions = installed.manifest.permissions.filter(
        (p) => p !== 'settings.self'
      );
      delete installed.manifest.settings;
      const host = await restartWithLegacyPaths(enabled);
      expect(host.listPlugins()[0].enabled).toBe(enabled);
      if (!enabled) await host.enablePlugin(id);
      expect(startWorker).not.toHaveBeenCalled();
      await host.setPluginSuspended(id, false);
      expect(startWorker).toHaveBeenCalledOnce();
      const record = startWorker.mock.calls[0][0];
      expect(record.manifest.contributes.commands?.map((c) => c.id)).toContain(id + '.stats');
      expect(record.manifest.permissions).toContain('settings.self');
      await host['registry'].initialize();
      expect(host.listPlugins()[0].approvedPermissions).toEqual(['commands.execute']);
      expect(host.listPlugins()[0].manifest.settings).toHaveProperty('greetingName');
    }
  );

  it('never replaces another local directory just because its ID matches the demo', async () => {
    const other = path.join(root, 'external');
    await fs.copy(demo, other);
    installed.installSource.value = installed.localPath = other;
    installed.manifest.contributes.commands = [];
    const host = await restartWithLegacyPaths(true);
    expect(host.listPlugins()[0].manifest.contributes.commands).toEqual([]);
    await expect(host.prepareDevelopmentDemo()).rejects.toThrow(
      'PLUGIN_DEVELOPMENT_DEMO_ID_CONFLICT'
    );
  });

  it.each(['ui', 'hybrid'] as const)(
    'opens only the main page of opted-in %s plugins',
    async (runtime) => {
      const id = installed.manifest.id;
      installed.manifest.runtime = runtime;
      delete installed.manifest.workerRuntime;
      delete installed.manifest.executionApiVersion;
      delete installed.manifest.activationEvents;
      installed.manifest.entry = { ui: 'dist/index.html', worker: 'dist/worker.html' };
      installed.resolvedEntryPaths.ui = path.join(demo, 'dist/index.html');
      await fs.ensureFile(path.join(demo, 'dist/worker.html'));
      if (runtime === 'ui') delete installed.manifest.entry.worker;
      installed.manifest.contributes.pages!.unshift({ id: 'extra', title: 'Extra' });
      installed.approvedPermissions.push('ui.contribute');
      // This is an ordinary local install, not the app-provided demo.
      const external = path.join(root, 'local');
      await fs.copy(demo, external);
      installed.installSource.value = installed.localPath = external;
      const host = await restartWithLegacyPaths(true);
      expect(host.listStartupPages()).toEqual([]);
      items[id] = { openWindowOnStartup: true };
      expect(host.listStartupPages().map((p) => p.pageId)).toEqual(['main']);
      await host.disablePlugin(id);
      expect(host.listStartupPages()).toEqual([]);
    }
  );

  it('persists the pooled entry and only the approved permissions across registry reloads', async () => {
    const host = new PluginHost();
    await host['registry'].initialize();
    expect(await host.prepareDevelopmentDemo()).toMatchObject({
      resolvedEntryPaths: installed.resolvedEntryPaths,
      approvedPermissions: ['commands.execute'],
    });
    await host.approvePermissions(installed.manifest.id, []);
    await host['registry'].initialize();
    expect((await host.prepareDevelopmentDemo()).approvedPermissions).toEqual([]);
  });

  it.each([true, false])(
    'recovers the declared worker on activation (enabled=%s)',
    async (enabled) => {
      const host = await restartWithLegacyPaths(enabled);
      if (!enabled) await host.enablePlugin(installed.manifest.id);
      await host['registry'].initialize();
      const reopened = await host.prepareDevelopmentDemo();
      expect(startWorker).not.toHaveBeenCalled();
      await host.setPluginSuspended(installed.manifest.id, false);
      expect(startWorker).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          resolvedEntryPaths: installed.resolvedEntryPaths,
          approvedPermissions: ['commands.execute'],
        }),
        expect.any(AbortSignal)
      );
      expect(reopened).toMatchObject({
        enabled: true,
        resolvedEntryPaths: installed.resolvedEntryPaths,
      });
    }
  );

  it('rejects a missing worker without substituting the UI or enabling the plugin', async () => {
    const host = await restartWithLegacyPaths(false);
    await fs.remove(path.join(demo, 'dist/worker.js'));
    await expect(host.enablePlugin(installed.manifest.id)).rejects.toThrow(
      'Plugin entry not found'
    );
    expect(startWorker).not.toHaveBeenCalled();
    expect((await host.prepareDevelopmentDemo()).enabled).toBe(false);
  });
});

describe('restoring standalone native tools', () => {
  const viewer = 'guyantools.image-viewer';
  const lyrics = 'guyantools.desktop-lyrics';
  const screenshot = 'guyantools.screenshot-native';

  let root: string;
  let catalog: BuiltinNativePlugins;

  async function install(id: string, enabled = true, approved = true) {
    // Exercise the catalog and launch checks against real manifests and inert test binaries.
    const file = 'guyantools.plugin.json';
    const directory = path.join(root, id);
    await fs.copy(path.resolve(__dirname, '../../../../resources/native-plugins', id, file), path.join(directory, file));
    await fs.outputFile(path.join(directory, 'bin', id.slice('guyantools.'.length) + '.exe'), 'fixture');
    const { manifest, resolvedEntryPaths } = (await catalog.register(id))!;
    const record: InstalledPluginRecord = {
      manifest,
      installSource: { type: 'builtin', value: directory },
      resolvedEntryPaths,
      approvedPermissions: approved ? manifest.permissions : [],
      enabled,
      status: enabled ? 'enabled' : 'disabled',
      installedAt: '2026-01-01',
      updatedAt: '2026-01-01',
    };
    await dbManager.getDatabase().upsertPlugin(JSON.stringify(record));
  }

  beforeEach(async () => {
    for (const id of Object.keys(items)) delete items[id];
    await dbManager.initializeInMemory();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-native-restore-'));
    catalog = new BuiltinNativePlugins(root, false, new PluginManifestResolver());
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  async function restore() {
    const host = new PluginHost();
    host['nativePlugins'] = catalog;
    const start = vi.spyOn(host['nativeRuntimes'], 'start');
    await host['registry'].initialize();
    await host['restoreEnabledPlugins']();
    return { host, start };
  }

  it('keeps both enabled without opening them by default and supports manual launch', async () => {
    await install(viewer);
    await install(lyrics);
    items[lyrics] = { openWindowOnStartup: 'true' };
    const { host, start } = await restore();
    expect(start).not.toHaveBeenCalled();
    expect(host.listPlugins().map((p) => p.status)).toEqual(['enabled', 'enabled']);
    await host.openNativeWindow(viewer);
    await host.openNativeWindow(viewer);
    expect(start.mock.calls.map(([id]) => id)).toEqual([viewer]);
    await host.disablePlugin(viewer);
    expect(host.listNativeRuntimes()).toEqual([]);
  });

  it('opens only the opted-in plugin and leaves session overlays to their host', async () => {
    await install(viewer);
    await install(lyrics);
    await install(screenshot);
    items[lyrics] = items[screenshot] = { openWindowOnStartup: true };
    const { host, start } = await restore();
    expect(start.mock.calls.map(([id]) => id)).toEqual([lyrics]);
    await expect(host.openNativeWindow(screenshot)).rejects.toThrow(
      'Standalone window unavailable'
    );
  });

  it('requires enablement and approval even with saved preferences', async () => {
    await install(viewer, false);
    await install(lyrics, true, false);
    items[viewer] = items[lyrics] = { openWindowOnStartup: true };
    const { host, start } = await restore();
    await expect(host.openNativeWindow(viewer)).rejects.toThrow('Plugin inactive');
    expect(host['registry'].get(lyrics)?.error).toContain('NATIVE_RUNTIME_PERMISSION_DENIED');
    await expect(host.openNativeWindow(lyrics)).rejects.toThrow('Plugin inactive');
    await host.enablePlugin(viewer);
    expect(start).not.toHaveBeenCalled();
  });
});
