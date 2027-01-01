import path from 'node:path';
import os from 'node:os';
import fs from 'fs-extra';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginDevSessionManager } from '../dev_session';
import type { InstalledPluginRecord, PluginDevSession } from '@/contracts/plugin_host';
import type { PluginStateDatabase } from '../services/plugin_state';
import { dbManager } from '@/core/database';
import { PluginHost } from '../index';
import { resolveNativePluginExecutable } from '../native_plugin_security';

const { app, startWorker, items } = vi.hoisted(() => ({
  items: {} as Record<string, Record<string, unknown>>,
  app: { getPath: () => 'test-user-data', getAppPath: vi.fn<() => string>(), isPackaged: false },
  startWorker: vi.fn<(record: InstalledPluginRecord) => Promise<void>>(),
}));

vi.mock('electron', () => ({
  app,
  BrowserWindow: class {},
}));
vi.mock('../execution/worker_consent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../execution/worker_consent')>()),
  askWorkerMode: vi.fn(async () => 'restricted'),
}));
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
    getCachedConfig: () => ({
      plugins: { items },
      appearance: { theme: 'light', surfaceMode: 'normal' },
    }),
  },
}));
vi.mock('../host_services', async () => {
  const { StorageService } = await import('../services/plugin_state');
  return {
    HostServiceRegistry: class {
      storage = new StorageService(() => dbManager.getDatabase() as unknown as PluginStateDatabase);
      capabilities = { register: vi.fn(), list: (): unknown[] => [] };
      commandRouter = { register: vi.fn() };
      loopback = { stopPlugin: vi.fn() };
      autoHotkey = { stopPlugin: vi.fn(), stopRuntime: vi.fn(), stopAll: vi.fn() };
      android = { stopSessionsForOwner: vi.fn() };
      resetPluginQuota = vi.fn();
    },
  };
});
vi.mock('../runtime_router', () => ({
  PluginRuntimeRouter: class {
    constructor(
      _host: unknown,
      _preload: unknown,
      _idle: unknown,
      private sessions: PluginDevSessionManager
    ) {}
    async connectDevSession(session: PluginDevSession) {
      return this.sessions.connect(session);
    }
    listDevSessions() {
      return this.sessions.list();
    }
    disconnectDevSession(id: string) {
      this.sessions.disconnect(id);
    }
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

  it('retires an old bundled desktop provider without deleting its data or separate installations', async () => {
    const host = new PluginHost();
    const registry = host['registry'];
    await registry.initialize();
    const id = 'test.old-desktop-widget';
    const provider: InstalledPluginRecord = {
      ...installed,
      manifest: {
        ...installed.manifest,
        id,
        runtime: 'worker',
        contributes: { desktopWidgets: [{ id: 'sample', title: 'Sample', render: 'declarative' }] },
      },
      installSource: { type: 'builtin', value: path.join(root, 'resources/desktop-plugins') },
    };
    await registry.upsert(provider);
    await host['hostServices'].storage.setPluginState(id, 'notes', 'keep');
    await host['removeLegacyBundledPlugins']();
    await registry.initialize();
    expect(registry.get(id)).toBeUndefined();
    expect(registry.get(installed.manifest.id)).toBeDefined();
    expect(await host['hostServices'].storage.getPluginState(id, 'notes')).toBe('keep');
    await registry.upsert({ ...provider, installSource: { type: 'local', value: demo } });
    await host['removeLegacyBundledPlugins']();
    expect(registry.get(id)?.installSource.type).toBe('local');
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
      expect(host['hostServices'].autoHotkey.stopPlugin).toHaveBeenCalledWith(id);
      expect(host.listStartupPages()).toEqual([]);
    }
  );

  it('persists the pooled entry and only the approved permissions across registry reloads', async () => {
    const host = new PluginHost();
    await host['registry'].initialize();
    expect(await host.prepareDevelopmentDemo()).toMatchObject({
      installSource: { workerConsent: { mode: 'restricted' } },
      resolvedEntryPaths: installed.resolvedEntryPaths,
      approvedPermissions: ['commands.execute'],
    });
    await host.approvePermissions(installed.manifest.id, []);
    await host['registry'].initialize();
    expect((await host.prepareDevelopmentDemo()).approvedPermissions).toEqual([]);
  });

  it.each(['keep', 'remove'] as const)(
    'honors %s when reinstalling after an uninstall and host restart',
    async (retention) => {
      const { id } = installed.manifest;
      const key = 'feed.sources.v1';
      const sources = [{ url: 'https://example.com/rss.xml' }];
      const host = new PluginHost();
      await host['registry'].initialize();
      // The mock Electron user-data path is shared across tests. The real directory
      // cleanup is covered with an isolated root in lifecycle_manager.test.ts.
      vi.spyOn(host['lifecycleManager']['pluginPaths'], 'remove').mockResolvedValue(undefined);
      await host['hostServices'].storage.setPluginState(id, key, sources);

      await host.backups.uninstallPluginWithState(id, retention);
      expect(host.listPlugins()).toEqual([]);

      const restarted = new PluginHost();
      await restarted['registry'].initialize();
      expect(await restarted.registerLocalPlugin(demo, ['storage.self'])).toMatchObject({
        manifest: { id },
        approvedPermissions: ['storage.self'],
      });
      expect(await restarted['hostServices'].storage.getPluginState(id, key)).toEqual(
        retention === 'keep' ? sources : null
      );
    }
  );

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
  const island = 'guyantools.lyric-island';
  const screenshot = 'guyantools.screenshot-native';

  let root: string;

  async function install(id: string, enabled = true, approved = true) {
    // Exercise normal local registration with real manifests and inert test binaries.
    const file = 'guyantools.plugin.json';
    const directory = path.join(root, id);
    await fs.copy(
      path.resolve(
        __dirname,
        '../../../../../native_apps/apps',
        id.slice('guyantools.'.length),
        file
      ),
      path.join(directory, file)
    );
    await fs.outputFile(
      path.join(directory, 'bin', id.slice('guyantools.'.length) + '.exe'),
      'fixture'
    );
    const host = new PluginHost();
    const record = await host.registerLocalPlugin(directory);
    expect(record.installSource.type).toBe('local');
    if (approved) await host.approvePermissions(id, record.manifest.permissions);
    if (enabled) await host['lifecycleManager'].enable(id);
  }

  beforeEach(async () => {
    for (const id of Object.keys(items)) delete items[id];
    await dbManager.initializeInMemory();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-native-restore-'));
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  async function restore() {
    const host = new PluginHost();
    const start = vi.spyOn(host['nativeRuntimes'], 'start');
    await host['registry'].initialize();
    await host['restoreEnabledPlugins']();
    return { host, start };
  }

  const windowsTest = it.runIf(process.platform === 'win32');
  async function stageScreenshot(resources: string) {
    const directory = path.join(resources, 'screenshot-native');
    const file = 'guyantools.plugin.json';
    await fs.copy(
      path.resolve(__dirname, '../../../../../native_apps/apps/screenshot-native', file),
      path.join(directory, file)
    );
    await fs.outputFile(path.join(directory, 'bin/screenshot-native.exe'), 'fixture');
    return directory;
  }

  windowsTest('migrates the workspace screenshot once and keeps its saved state on restart', async () => {
    const desktop = path.join(root, 'desktop');
    app.getAppPath.mockReturnValue(desktop);
    const legacy = await stageScreenshot(path.join(root, 'native_apps/apps'));
    const builtin = await stageScreenshot(path.join(desktop, 'resources'));
    const first = new PluginHost();
    const previous = await first.registerLocalPlugin(legacy);
    await first.approvePermissions(screenshot, previous.manifest.permissions);
    await first['lifecycleManager'].enable(screenshot);
    const key = 'screenshot.fixed-directories';
    await first['hostServices'].storage.setPluginState(screenshot, key, [{ path: 'D:/shots' }]);

    const host = new PluginHost();
    await host['registry'].initialize();
    await host['removeLegacyBundledPlugins']();
    await host['registerBuiltinNative'](screenshot);
    await host['registry'].initialize();
    await host['removeLegacyBundledPlugins']();
    const migrated = host['registry'].get(screenshot)!;
    expect(migrated).toMatchObject({
      enabled: true,
      status: 'enabled',
      installedAt: previous.installedAt,
      installSource: { type: 'builtin', value: builtin },
      approvedPermissions: previous.manifest.permissions,
    });
    expect(migrated.localPath).toBeFalsy();
    expect((await resolveNativePluginExecutable(migrated)).binaryPath).toBe(
      path.join(builtin, 'bin/screenshot-native.exe')
    );
    expect(await host['hostServices'].storage.getPluginState(screenshot, key)).toEqual([
      { path: 'D:/shots' },
    ]);
    await host['restoreEnabledPlugins']();
    expect(host['screenshotPlugin']().manifest.id).toBe(screenshot);
    expect(host.listNativeRuntimes()).toEqual([]);
    await expect(host.disablePlugin(screenshot)).rejects.toThrow('内置截图不能停用');
    await expect(host.uninstallPlugin(screenshot)).rejects.toThrow('内置截图不能卸载');
    await expect(host.registerLocalPlugin(legacy)).rejects.toThrow('内置截图不能替换');
    expect(host['screenshotPlugin']().installSource.type).toBe('builtin');
    expect(items[screenshot]).toBeUndefined();
    await host.approvePermissions(screenshot, ['ui.native-window']);
    await host['registerBuiltinNative'](screenshot);
    expect(host['registry'].get(screenshot)?.approvedPermissions).toEqual(['ui.native-window']);
  });

  windowsTest('upgrades the old catalog permissions without restoring an explicit opt-out', async () => {
    const desktop = path.join(root, 'desktop');
    app.getAppPath.mockReturnValue(desktop);
    const directory = await stageScreenshot(path.join(desktop, 'resources'));
    const host = new PluginHost();
    await host['registry'].initialize();
    await host['registerBuiltinNative'](screenshot);
    const first = host['registry'].get(screenshot)!;
    await host['registry'].upsert({
      ...first,
      manifest: { ...first.manifest, permissions: ['ui.native-window', 'system.clipboard'] },
      installSource: { type: 'builtin', value: path.join(desktop, 'resources/native-plugins', screenshot) },
      approvedPermissions: ['ui.native-window'],
    });
    await host['removeLegacyBundledPlugins']();
    await host['registerBuiltinNative'](screenshot);
    const current = host['registry'].get(screenshot)!;
    expect(current.installSource.value).toBe(directory);
    expect(current.approvedPermissions).toContain('ui.main-window');
    expect(current.approvedPermissions).not.toContain('system.clipboard');
  });

  windowsTest('resolves a fresh packaged screenshot only under its own resources directory', async () => {
    const resources = path.join(root, 'installed/resources');
    const previous = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
    Object.defineProperty(process, 'resourcesPath', { configurable: true, value: resources });
    app.isPackaged = true;
    try {
      const host = new PluginHost();
      await host['registry'].initialize();
      await expect(host['registerBuiltinNative'](screenshot)).rejects.toThrow('BUILTIN_SCREENSHOT_MISSING');
      const directory = await stageScreenshot(resources);
      await host['registerBuiltinNative'](screenshot);
      await host['restoreEnabledPlugins']();
      const record = host['screenshotPlugin']();
      expect(record.installSource).toEqual({ type: 'builtin', value: directory });
      expect(record.approvedPermissions).toEqual(record.manifest.permissions);
      await expect(resolveNativePluginExecutable({
        ...record,
        installSource: { type: 'builtin', value: path.join(resources, 'desktop-widgets') },
      })).rejects.toThrow('NATIVE_RUNTIME_SOURCE_INVALID');
      await expect(resolveNativePluginExecutable({
        ...record,
        resolvedEntryPaths: { native: { win32: path.join(root, 'bin/screenshot-native.exe') } },
      })).rejects.toThrow('NATIVE_RUNTIME_PATH_INVALID');
      expect(host.listNativeRuntimes()).toEqual([]);
    } finally {
      app.isPackaged = false;
      if (previous) Object.defineProperty(process, 'resourcesPath', previous);
      else Reflect.deleteProperty(process, 'resourcesPath');
    }
  });

  windowsTest('keeps an unrelated screenshot installation separate from the bundled program', async () => {
    const desktop = path.join(root, 'desktop');
    app.getAppPath.mockReturnValue(desktop);
    await stageScreenshot(path.join(desktop, 'resources'));
    await install(screenshot);
    const host = new PluginHost();
    await host['registry'].initialize();
    await expect(host['registerBuiltinNative'](screenshot)).rejects.toThrow('BUILTIN_SCREENSHOT_ID_CONFLICT');
    expect(host['registry'].get(screenshot)?.installSource.type).toBe('local');
  });

  it('retires only legacy native records, retaining ordinary installations and plugin data', async () => {
    await install(viewer);
    await install(lyrics);
    const host = new PluginHost();
    await host['registry'].initialize();
    const previous = host['registry'].get(viewer)!;
    await host['registry'].upsert({ ...previous, installSource: { type: 'builtin', value: root } });
    const uninstall = vi.spyOn(host['lifecycleManager'], 'uninstall');
    await host['removeLegacyBundledPlugins']();
    await host['registry'].initialize();
    expect(host.listPlugins().map((p) => p.manifest.id)).toEqual([lyrics]);
    expect(uninstall).not.toHaveBeenCalled();
    await expect(host.prewarmNativeScreenshot()).resolves.toBeUndefined();
    await expect(host.startNativeScreenshot({ mode: 'region' })).rejects.toThrow(
      'NATIVE_SCREENSHOT_PLUGIN_UNAVAILABLE'
    );
  });

  it('watches atomic session replacements, preserves the installed entry and drops the override on detach', async () => {
    await install(island);
    items[island] = { runOnStartup: true };
    const { host, start } = await restore();
    const directory = path.join(root, island);
    const file = path.join(directory, '.guyantools/plugin.dev.json');
    const session = {
      pluginId: island,
      rootPath: directory,
      sessionToken: 'x'.repeat(32),
      host: '127.0.0.1' as const,
      startedAt: new Date().toISOString(),
      nativeEntry: 'bin/dev1.exe',
    };
    const update = async (entry: string) => {
      await fs.outputFile(path.join(directory, entry), 'dev');
      await fs.outputJSON(file + '.tmp', {
        ...session,
        nativeEntry: entry,
        startedAt: new Date().toISOString(),
      });
      await fs.rename(file + '.tmp', file);
    };
    try {
      await update(session.nativeEntry);
      await host.connectDevSessionFromFile(directory);
      expect(start).not.toHaveBeenCalled();
      await host.runStartupPlugins();
      expect(start.mock.calls[0][4]).toBe(path.join(directory, 'bin/dev1.exe'));
      await expect(host.connectDevSession({ ...session, rootPath: root })).rejects.toThrow(
        'SOURCE_MISMATCH'
      );
      await expect(
        host.connectDevSession({ ...session, nativeEntry: 'bin/missing.exe' })
      ).rejects.toThrow();
      expect(host.listDevSessions()[0].nativeEntry).toBe('bin/dev1.exe');
      await update('bin/dev2.exe');
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2), { timeout: 4000 });
      expect(start.mock.calls[1][4]).toBe(path.join(directory, 'bin/dev2.exe'));
      expect(host.listNativeRuntimes()).toMatchObject([
        { pluginId: island, startedOnStartup: true },
      ]);
      expect(host.listPlugins()[0].resolvedEntryPaths.native!.win32).toBe(
        path.join(directory, 'bin/lyric-island.exe')
      );
      await fs.remove(file);
      await vi.waitFor(() => expect(host.listDevSessions()).toEqual([]), { timeout: 4000 });
      expect(host.listNativeRuntimes()).toEqual([]);
      expect(host['nativeWatchers'].size).toBe(0);
    } finally {
      await host.disconnectDevSession(island);
    }
  });

  it('refuses native dev sessions for remote installs and after revocation', async () => {
    await install(viewer);
    const { host } = await restore();
    const session = {
      pluginId: viewer,
      rootPath: path.join(root, viewer),
      sessionToken: 'x'.repeat(32),
      host: '127.0.0.1' as const,
      startedAt: new Date().toISOString(),
      nativeEntry: 'bin/image-viewer.exe',
    };
    const record = host['registry'].get(viewer)!;
    await host['registry'].upsert({ ...record, installSource: { type: 'git' } });
    await expect(host.connectDevSession(session)).rejects.toThrow('NATIVE_DEV_SOURCE_MISMATCH');
    await host['registry'].upsert({ ...record, approvedPermissions: [] });
    await expect(host.connectDevSession(session)).rejects.toThrow(
      'NATIVE_RUNTIME_PERMISSION_DENIED'
    );
    expect(host.listDevSessions()).toEqual([]);
  });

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

  it('starts a configured native runtime without opening its settings window', async () => {
    await install(island);
    await install(viewer);
    await install(screenshot);
    items[island] = items[viewer] = items[screenshot] = { runOnStartup: true };
    const { host, start } = await restore();
    expect(start).not.toHaveBeenCalled();
    const open = vi.spyOn(host, 'openNativeWindow');
    await Promise.all([host.runStartupPlugins(), host.runStartupPlugins()]);
    expect(start.mock.calls.map(([id]) => id)).toEqual([island]);
    expect(open).not.toHaveBeenCalled();
    expect(host.listStartupPages()).toEqual([]);
    expect(host.listNativeRuntimes()).toMatchObject([
      { pluginId: island, state: 'ready', startedOnStartup: true },
    ]);
    await host.stopNativeRuntime(island);
    await host.runStartupPlugins();
    expect(host.listNativeRuntimes()).toEqual([]);
  });

  it.each([
    [{ openWindowOnStartup: true }, true],
    [{ openWindowOnStartup: true, runOnStartup: false }, false],
    [{ runOnStartup: 'true' }, false],
    [{}, false],
  ] as const)('resolves the saved startup preference %o', async (settings, expected) => {
    await install(island);
    items[island] = settings;
    const { host, start } = await restore();
    expect(start).not.toHaveBeenCalled();
    await host.runStartupPlugins();
    expect(start).toHaveBeenCalledTimes(expected ? 1 : 0);
  });

  it('does not start disabled plugins or treat manual enable as launch', async () => {
    await install(island, false);
    items[island] = { runOnStartup: true };
    const { host, start } = await restore();
    await host.runStartupPlugins();
    await host.enablePlugin(island);
    expect(start).not.toHaveBeenCalled();
  });

  it('skips the configured plugin in safe mode', async () => {
    await install(island);
    items[island] = { runOnStartup: true };
    const { host, start } = await restore();
    Object.assign(host['startup'], { safeMode: true });
    await host.runStartupPlugins();
    expect(start).not.toHaveBeenCalled();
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
