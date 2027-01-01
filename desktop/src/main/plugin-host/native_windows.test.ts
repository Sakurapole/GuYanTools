import { pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import os from 'node:os';
import type { PluginDevSessionManager } from './dev_session';
import type { InstalledPluginRecord, PluginDevSession } from '@/contracts/plugin_host';
import path from 'node:path';
import type { PluginHost } from './index';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import type { DesktopAction, DesktopCard, DesktopSnapshot } from '@/contracts/desktop_widgets';

vi.mock('electron', () => ({
  app: {
    getPath: () => process.cwd(),
    getAppPath: () => process.env.GUYANTOOLS_TEST_DESKTOP_APP_ROOT || process.cwd(),
    isPackaged: false,
    getAppMetrics: (): never[] => [],
  },
  webContents: { getAllWebContents: (): never[] => [] },
  BrowserWindow: class {},
  safeStorage: {},
}));
vi.mock('../app-config/manager', () => ({
  appConfigManager: {
    updateConfig: vi.fn(),
    getCachedConfig: () => ({
      appearance: { theme: 'light', surfaceMode: 'normal' },
      plugins: {
        unloadAfterMinutes: 10,
        items: {
          'guyantools.lyric-island': { runOnStartup: true },
          'guyantools.desktop-widgets': { runOnStartup: true },
        },
      },
    }),
  },
}));
vi.mock('../../core/plugin_core/plugin_manager', () => ({ default: class {} }));
vi.mock('../../core/database', () => ({
  dbManager: {
    getDatabase: () => ({
      getActiveHomeWorkspaceKey: async () => 'test',
      listHomeWorkspaces: async () => [{ key: 'test', name: 'Test' }],
      getHomeLayoutMetadata: async () => ({
        workspaceKey: 'test',
        categories: [
          {
            widgets: [
              {
                id: 'island-card',
                sourceType: 'plugin',
                widgetType: 'plugin',
                widgetConfig: JSON.stringify({
                  pluginId: 'guyantools.lyric-island',
                  widgetId: 'settings',
                }),
              },
              {
                id: 'desktop-settings',
                sourceType: 'plugin',
                widgetType: 'plugin',
                widgetConfig: JSON.stringify({
                  pluginId: 'guyantools.desktop-widgets',
                  widgetId: 'settings',
                }),
              },
            ],
          },
        ],
      }),
    }),
  },
}));
vi.mock('../windows', () => ({ showNotification: vi.fn(), showScreenshotWindow: vi.fn() }));
vi.mock('./plugin_registry', () => ({
  PluginRegistry: class {
    private readonly records = new Map<string, InstalledPluginRecord>();
    get(id: string) {
      return this.records.get(id);
    }
    list() {
      return [...this.records.values()];
    }
    async upsert(record: InstalledPluginRecord) {
      this.records.set(record.manifest.id, record);
      return record;
    }
    async updateStatus(id: string, status: string, enabled: boolean) {
      return Object.assign(this.get(id)!, { status, enabled });
    }
    async updateStartFailures() {}
  },
}));
vi.mock('./runtime_router', () => ({
  PluginRuntimeRouter: class {
    constructor(
      _host: unknown,
      _preload: unknown,
      _delay: unknown,
      private sessions: PluginDevSessionManager
    ) {}
    async connectDevSession(session: PluginDevSession) {
      return this.sessions.connect(session);
    }
    listDevSessions() {
      return this.sessions.list();
    }
    configureExecutions = vi.fn();
    listRuntimeInventory = (): never[] => [];
    poolDiagnostics = (): undefined => undefined;
    async warmHostOverlay() {}
    async stopAll() {}
    async stopWorker() {}
    hasWorkerCommand() {
      return false;
    }
    async unmountUiPage() {}
    async unmountKnowledgeEditorsForPlugin() {}
  },
}));

async function inspectDesktopWindow(pid: number, mode: 'lyrics' | 'titles' | 'material') {
  const { promisify } = await import('node:util');
  const { execFile } = await import('node:child_process');
  const file = path.resolve(
    __dirname,
    '../../../../native_apps/apps/desktop-widgets/tests/windows_cards.py'
  );
  const { stdout } = await promisify(execFile)('python', [file, String(pid), mode], {
    windowsHide: true,
    timeout: 3000,
  });
  return JSON.parse(stdout) as unknown;
}

async function desktopTitles(pid: number | undefined, mode: 'lyrics' | 'titles') {
  if (!pid) return [];
  return (await inspectDesktopWindow(pid, mode)) as string[];
}

async function verifyDesktopMaterial(
  pid: number,
  dark: boolean,
  acrylic: boolean,
  settings: boolean
) {
  const expected = { dark: Number(dark), backdrop: acrylic ? 3 : 1 };
  await vi.waitFor(
    async () => expect(await inspectDesktopWindow(pid, 'material')).toMatchObject(expected),
    { timeout: 4000, interval: 140 }
  );
  const state = (await inspectDesktopWindow(pid, 'material')) as { hwnd: number };
  console.log('desktop material', state);
  const directory = process.env.GUYANTOOLS_TEST_DESKTOP_MATERIAL_SHOTS;
  if (!directory || !settings) return;
  const label = (dark ? 'dark' : 'light') + (acrylic ? '-acrylic' : '-normal');
  const { promisify } = await import('node:util');
  const { execFile } = await import('node:child_process');
  const file = path.resolve(
    __dirname,
    '../../../../native_apps/apps/desktop-widgets/tests/windows_material.py'
  );
  const { stdout } = await promisify(execFile)(
    'python',
    [file, String(pid), String(state.hwnd), directory, label],
    { windowsHide: true, timeout: 5500 }
  );
  console.log('desktop composition', label, stdout.trim());
}

async function install(host: PluginHost, id: string) {
  vi.spyOn(host['hostServices'].storage, 'removePluginState').mockResolvedValue(undefined);
  const project =
    id === 'guyantools.wallpaper-engine' && process.env.GUYANTOOLS_TEST_CARD_PLUGINS
      ? path.resolve(process.env.GUYANTOOLS_TEST_CARD_PLUGINS, 'wallpaper-engine')
      : id === 'guyantools.desktop-lyrics' && process.env.GUYANTOOLS_TEST_DESKTOP_LYRICS_ROOT
        ? path.resolve(process.env.GUYANTOOLS_TEST_DESKTOP_LYRICS_ROOT)
        : id === 'guyantools.desktop-widgets' && process.env.GUYANTOOLS_TEST_DESKTOP_APP_ROOT
          ? path.resolve(process.env.GUYANTOOLS_TEST_DESKTOP_APP_ROOT, 'resources/desktop-widgets')
          : path.resolve(__dirname, '../../../../native_apps/apps', id.slice('guyantools.'.length));
  const record = await host.registerLocalPlugin(project);
  expect(record.approvedPermissions).toEqual([]);
  await host.approvePermissions(id, record.manifest.permissions);
}

it('registers the screenshot button only for an enabled, authorized native plugin',async()=>{
  const {PluginHost}=await import('./index');
  const {appConfigManager}=await import('../app-config/manager');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'guyantools-screenshot-entry-'));
  const host=new PluginHost();
  const capture=vi.spyOn(host,'startNativeScreenshot').mockResolvedValue({accepted:true,sessionId:'test'});
  const config=appConfigManager.getCachedConfig();
  const getConfig=vi.spyOn(appConfigManager,'getCachedConfig').mockReturnValue(config);
  vi.spyOn(host['hostServices'].storage,'removePluginState').mockResolvedValue(undefined);
  const list=()=>host.extensionRegistry.list('main.floating');
  try{
    expect(list()).toEqual([]);
    const manifest=JSON.parse(await fs.readFile(path.resolve(__dirname,'../../../../native_apps/apps/screenshot-native/guyantools.plugin.json'),'utf8'));
    const id=manifest.id;
    manifest.nativeUi.entry={[process.platform]:'bin/screenshot-native.exe'};
    await fs.mkdir(path.join(directory,'bin'));
    await fs.writeFile(path.join(directory,'bin/screenshot-native.exe'),'fixture');
    await fs.writeFile(path.join(directory,'guyantools.plugin.json'),JSON.stringify(manifest));
    const registered=await host.registerLocalPlugin(directory);
    expect(list()).toEqual([]);
    const withoutUI=registered.manifest.permissions.filter(p=>p!=='ui.main-window');
    await host.approvePermissions(id,withoutUI);
    await host.enablePlugin(id);
    expect(list()).toEqual([]);
    await host.approvePermissions(id,registered.manifest.permissions);
    expect(list()).toMatchObject([{id:'capture',pluginId:id,title:'截图',icon:'scan-line'}]);
    expect(host.listNativeRuntimes()).toEqual([]);
    const run=()=>host.extensionRegistry.execute(id,'capture','main.floating');
    await run();
    expect(capture).toHaveBeenCalledExactlyOnceWith({mode:'region'});
    await expect(host['hostServices'].commandRouter.execute(id,id+'.capture')).rejects.toThrow('PLUGIN_COMMAND_DENIED');
    config.plugins.items[id]={hiddenMainWindowItems:['capture']};
    expect(list()).toEqual([]);
    await expect(run()).rejects.toThrow('UNAVAILABLE');
    config.plugins.items[id]={};
    expect(list()).toHaveLength(1);
    await host.approvePermissions(id,withoutUI);
    expect(list()).toEqual([]);
    await expect(run()).rejects.toThrow('UNAVAILABLE');
    await host.approvePermissions(id,registered.manifest.permissions);
    await host.disablePlugin(id);
    expect(list()).toEqual([]);
    expect(capture).toHaveBeenCalledOnce();
  }finally{
    getConfig.mockRestore();
    await host.dispose();
    await fs.rm(directory,{recursive:true,force:true});
  }
});

it.runIf(process.platform === 'win32')(
  'upgrades a bundled desktop engine without touching layout, startup preference or another source',
  async () => {
    const { PluginHost, BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID: id } = await import('./index');
    const { appConfigManager } = await import('../app-config/manager');
    const { app } = await import('electron');
    const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-desktop-register-'));
    const root = path.join(appRoot, 'resources/desktop-widgets');
    const appPath = vi.spyOn(app, 'getAppPath').mockReturnValue(appRoot);
    const config = appConfigManager.getCachedConfig();
    delete config.plugins.items[id];
    const getConfig = vi.spyOn(appConfigManager, 'getCachedConfig').mockReturnValue(config);
    const update = vi.mocked(appConfigManager.updateConfig).mockClear();
    const host = new PluginHost();
    const clear = vi.spyOn(host['hostServices'].storage, 'removePluginState').mockResolvedValue(undefined);
    try {
      await fs.mkdir(path.join(root, 'bin'), { recursive: true });
      await fs.copyFile(
        path.resolve(__dirname, '../../../../native_apps/apps/desktop-widgets/guyantools.plugin.json'),
        path.join(root, 'guyantools.plugin.json')
      );
      await fs.writeFile(path.join(root, 'bin/desktop-widgets.exe'), 'fixture only');
      await host['registerBuiltinDesktopWidgets']();
      const first = host['registry'].get(id)!;
      expect(first.installSource).toEqual({ type: 'builtin', value: root });
      expect(first.enabled).toBe(true);
      expect(update).toHaveBeenCalledWith({ plugins: { items: { [id]: { runOnStartup: true } } } });
      config.plugins.items[id] = { runOnStartup: false };
      await host['registry'].upsert({
        ...first,
        manifest: { ...first.manifest, version: '0.0.1' },
      });
      await host['registerBuiltinDesktopWidgets']();
      expect(host['registry'].get(id)?.installedAt).toBe(first.installedAt);
      expect(host['registry'].get(id)?.manifest.version).toBe(first.manifest.version);
      expect(update).toHaveBeenCalledTimes(1);
      const local = { type: 'local' as const, value: path.join(appRoot, 'unrelated') };
      await host['registry'].upsert({ ...first, installSource: local });
      await expect(host['registerBuiltinDesktopWidgets']()).rejects.toThrow('ID_CONFLICT');
      expect(host['registry'].get(id)?.installSource).toEqual(local);
      expect(clear).not.toHaveBeenCalled();
      expect(host.listNativeRuntimes()).toHaveLength(0);
    } finally {
      getConfig.mockRestore();
      appPath.mockRestore();
      await host.dispose();
      await fs.rm(appRoot, { recursive: true, force: true });
    }
  }
);

// Opt-in because these tests open real Windows GUI processes, never a user's database.
describe.runIf(process.env.GUYANTOOLS_TEST_NATIVE_WINDOWS === '1' && process.platform === 'win32')(
  'native Windows applications',
  () => {
    it.runIf(process.env.GUYANTOOLS_TEST_RUST_CLI === '1')(
      'reloads a CLI-generated Slint window from an atomic dev file change',
      async () => {
        const { PluginHost } = await import('./index');
        const cliPath = path.resolve(__dirname, '../../../../packages/plugin-cli/dist/index.js');
        const cli = await import(/* @vite-ignore */ pathToFileURL(cliPath).href);
        const host = new PluginHost();
        vi.spyOn(host['hostServices'].storage, 'removePluginState').mockResolvedValue(undefined);
        const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-rust-window-'));
        let dev: { stop: () => Promise<void> } | undefined;
        try {
          const project = await cli.createNativePlugin('live-counter', 'slint', parent, {
            pluginId: 'demo.live-counter',
          });
          dev = await cli.devNativePlugin({ rootPath: project });
          const { manifest } = await host.registerLocalPlugin(project);
          await host.approvePermissions(manifest.id, manifest.permissions);
          await host.enablePlugin(manifest.id);
          await host.connectDevSessionFromFile(project);
          await host.openNativeWindow(manifest.id);
          const [first] = host.listNativeRuntimes();
          expect(first.pid).toBeGreaterThan(0);
          const file = path.join(project, 'src/main.rs');
          await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('420px', '430px'));
          await vi.waitFor(
            () => {
              const [next] = host.listNativeRuntimes();
              expect(next?.generation).toBeGreaterThan(first.generation);
              expect(next?.pid).not.toBe(first.pid);
              expect(next?.state).toBe('ready');
            },
            { interval: 250, timeout: 120000 }
          );
          await dev.stop();
          await vi.waitFor(() => expect(host.listNativeRuntimes()).toEqual([]), { timeout: 4000 });
          expect(host.listDevSessions()).toEqual([]);
          expect(host.listPlugins()[0].resolvedEntryPaths.native!.win32).toBe(
            path.join(project, 'bin/live-counter.exe')
          );
        } finally {
          await dev?.stop();
          await host.dispose();
          await fs.rm(parent, { force: true, recursive: true, maxRetries: 5 });
        }
      },
      360000
    );

    it('starts only the lyric island on playback and samples its real PID', async () => {
      const { PluginHost } = await import('./index');
      const { listVisibleWindowsNative } = await import('@guyantools/core');
      const id = 'guyantools.lyric-island';
      const host = new PluginHost();
      const windows = async () =>
        (JSON.parse(await listVisibleWindowsNative()) as { processName?: string; title: string }[])
          .filter((w) => w.processName?.toLowerCase() === 'lyric-island.exe')
          .map((w) => w.title);
      vi.spyOn(host['nativeServices'], 'request').mockImplementation(async (_, __, channel) => {
        if (channel === 'storage.get') return { online: false, docked: false };
        if (channel === 'media.get-state')
          return { playing: true, positionMs: 1000, title: '离线测试', artist: '测试' };
        return null;
      });
      try {
        await install(host, id);
        await host.enablePlugin(id);
        expect(host.listTrayContributions().map((entry) => entry.pluginId)).toContain(id);
        expect(host.listNativeRuntimes()).toEqual([]);
        await host.runStartupPlugins();
        const [runtime] = host.listNativeRuntimes();
        expect(runtime).toMatchObject({ pluginId: id, startedOnStartup: true });
        const sample = () => host.listPluginRuntimeMetrics().find((item) => item.pluginId === id);
        expect(sample()).toMatchObject({
          status: 'running',
          pids: [runtime.pid],
          startedOnStartup: true,
        });
        await vi.waitFor(async () => expect(await windows()).toEqual(['灵动词岛']), {
          timeout: 8000,
        });
        await vi.waitFor(() => {
          const row = sample();
          expect(row?.cpuPercent).toBeGreaterThanOrEqual(0);
          expect(row?.workingSetKiB).toBeGreaterThan(0);
          expect(row?.privateKiB).toBeGreaterThan(0);
        });
        const read = () => host.executeTrayCommand(id, 'quick-settings');
        expect(await read()).toMatchObject({ enabled: true, docked: 'free', opacity: 100 });
        expect(await host.executeTrayCommand(id, 'two-lines', true)).toMatchObject({
          'two-lines': true,
        });
        await host.executeTrayCommand(id, 'opacity', 72);
        await host.executeTrayCommand(id, 'karaoke', false);
        await host.executeTrayCommand(id, 'docked', 'top');
        expect(await read()).toEqual({
          enabled: true,
          docked: 'top',
          opacity: 72,
          'two-lines': true,
          karaoke: false,
        });
        await host.executeTrayCommand(id, 'enabled', false);
        await vi.waitFor(async () => expect(await windows()).toEqual([]));
        await host.executeTrayCommand(id, 'enabled', true);
        await vi.waitFor(async () => expect(await windows()).toEqual(['灵动词岛']));
        await host.executeTrayCommand(id, 'open-settings');
        await vi.waitFor(
          async () => expect(await windows()).toContain('灵动词岛设置 · GuYanTools'),
          { timeout: 8000 }
        );
        expect(host.listNativeRuntimes().map((item) => item.pid)).toEqual([runtime.pid]);
        await host.disablePlugin(id);
        expect(sample()?.status).toBe('disabled');
      } finally {
        await host.dispose();
      }
    }, 30000);

    it('opens the contributed desktop-lyrics window and removes its entry on disable', async () => {
      const { PluginHost } = await import('./index');
      const host = new PluginHost();
      const id = 'guyantools.desktop-lyrics';
      const entries = () =>
        host.listContributions().desktopWidgets.filter((row) => row.pluginId === id);
      vi.spyOn(host['nativeServices'], 'request').mockResolvedValue(null);
      try {
        await install(host, id);
        host.bindMainWindow({
          webContents: { id: 123, send: vi.fn(), isDestroyed: () => false },
        } as unknown as BrowserWindow);
        expect(entries()).toEqual([]);
        await host.enablePlugin(id);
        expect(entries()).toMatchObject([
          { contribution: { id: 'lyrics', render: 'native', windowId: 'lyrics' } },
        ]);
        await host.controlNativeWindow(123, id, 'show');
        const pid = host.listNativeRuntimes().find((item) => item.pluginId === id)?.pid;
        expect(pid).toBeGreaterThan(0);
        const visible = async (shown: boolean) =>
          vi.waitFor(
            async () => {
              expect(await desktopTitles(pid, 'lyrics')).toEqual(shown ? ['桌面歌词 · GuYanTools'] : []);
            },
            { timeout: 8000, interval: 120 }
          );
        await visible(true);
        await host.controlNativeWindow(123, id, 'hide');
        await visible(false);
        await host.controlNativeWindow(123, id, 'show');
        await visible(true);
        await host.disablePlugin(id);
        await visible(false);
        expect(entries()).toEqual([]);
        expect(host.listNativeRuntimes()).toHaveLength(0);
      } finally {
        await host.dispose();
      }
    }, 30000);

    it('blanks and restores a standalone native desktop component without a Web window', async () => {
      const { PluginHost, BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID: engine } = await import('./index');
      const host = new PluginHost();
      const id = 'guyantools.desktop-lyrics';
      const storage = new Map<string, unknown>();
      vi.spyOn(host['nativeServices'], 'request').mockImplementation(
        async (_, __, channel, data) => {
          if (!channel.startsWith('storage.')) return null;
          const { key, value } = data as { key: string; value: unknown };
          if (channel === 'storage.get') return storage.get(key) ?? null;
          if (channel === 'storage.set') storage.set(key, value);
          if (channel === 'storage.delete') storage.delete(key);
          return null;
        }
      );
      host.bindMainWindow({
        webContents: { id: 123, send: vi.fn(), isDestroyed: () => false },
      } as unknown as BrowserWindow);
      // Send the same notification as a blank-area gesture, without touching
      // the user's actual Explorer icon visibility or injecting global input.
      const blank = (hidden: boolean) =>
        host['nativeRuntimes'].notifyEvent(engine, {
          version: 1,
          type: 'event',
          channel: 'runtime.desktop.visibility',
          payload: { showing: !hidden, blankDesktop: hidden },
        });
      try {
        await host['registerBuiltinDesktopWidgets']();
        await host.enablePlugin(engine);
        await host.desktopControl(123, { op: 'read', start: true });
        await install(host, id);
        await host.enablePlugin(id);
        await host.openNativeWindow(id);
        const runtime = () => host.listNativeRuntimes().find((item) => item.pluginId === id);
        const pid = runtime()?.pid;
        expect(pid).toBeGreaterThan(0);
        const visible = (shown: boolean) =>
          vi.waitFor(async () => {
            expect(runtime()?.pid).toBe(pid);
            expect(runtime()?.state).toBe(shown ? 'visible' : 'hidden');
            expect(await desktopTitles(pid, 'lyrics')).toEqual(shown ? ['桌面歌词 · GuYanTools'] : []);
          }, { timeout: 6000, interval: 100 });
        await visible(true);
        const web = vi.spyOn(host.desktopWindows, 'setShowing');
        const events = vi.spyOn(host['nativeRuntimes'], 'notifyEvent');
        for (const show of [false, true]) {
          await host.executePluginCommand(engine, engine + '.toggle');
          await vi.waitFor(() => expect(web).toHaveBeenLastCalledWith(show));
          expect(events).toHaveBeenCalledWith(
            engine,
            expect.objectContaining({
              channel: 'runtime.desktop.visibility',
              payload: { showing: show, blankDesktop: false },
            })
          );
          await visible(true);
        }
        await blank(true);
        await visible(false);
        await blank(false);
        await visible(true);
        await host.controlNativeWindow(123, id, 'hide');
        await visible(false);
        await blank(true);
        await blank(false);
        await visible(false);
        await host.controlNativeWindow(123, id, 'show');
        await visible(true);
        await blank(true);
        await visible(false);
        await host.stopNativeRuntime(engine);
        await visible(true);
        expect(storage.has('desktop-icons-session.v1')).toBe(false);
      } finally {
        await host.dispose();
      }
    }, 40000);

    it('authenticates desktop configuration and shares state with native controls in one process', async () => {
      const { PluginHost } = await import('./index');
      const host = new PluginHost();
      const id = 'guyantools.desktop-widgets';
      const storage = new Map<string, unknown>();
      vi.spyOn(host['nativeServices'], 'request').mockImplementation(
        async (_, __, channel, data) => {
          const { key, value } = data as { key: string; value: unknown };
          if (channel === 'storage.get') return storage.get(key) ?? null;
          if (channel === 'storage.set') storage.set(key, value);
          if (channel === 'storage.delete') storage.delete(key);
          return null;
        }
      );
      host.bindMainWindow({
        webContents: { id: 123, send: vi.fn(), isDestroyed: () => false },
      } as unknown as BrowserWindow);
      const read = async (start = false) =>
        (await host.desktopControl(123, { op: 'read', start })) as DesktopSnapshot;
      const apply = async (s: DesktopSnapshot, action: DesktopAction) =>
        (await host.desktopControl(123, {
          op: 'apply',
          revision: s.revision,
          generation: s.generation,
          action,
        })) as DesktopSnapshot;
      const measure = async (label: string) => {
        if (!process.env.GUYANTOOLS_TEST_IDLE_SECONDS) return;
        const { promisify } = await import('node:util');
        const { execFile } = await import('node:child_process');
        const file = path.resolve(
          __dirname,
          '../../../../native_apps/apps/desktop-widgets/tests/measure_idle.py'
        );
        const pid = host.listNativeRuntimes().find((r) => r.pluginId === id)!.pid!;
        const { stdout } = await promisify(execFile)(
          'python',
          [file, String(pid), process.env.GUYANTOOLS_TEST_IDLE_SECONDS],
          { windowsHide: true, timeout: 26000 }
        );
        console.log('desktop idle', label, stdout.trim());
      };
      try {
        await host['registerBuiltinDesktopWidgets']();
        await host.enablePlugin(id);
        await expect(host.desktopControl(33, { op: 'read', start: true })).rejects.toThrow(
          'DESKTOP_UNAVAILABLE'
        );
        await expect(read()).rejects.toThrow('DESKTOP_STOPPED');
        await read(true);
        await vi.waitFor(async () => expect((await read()).ready).toBe(true), { timeout: 6000 });
        await measure('empty');
        expect((await read()).providers).toEqual([]);
        const provider = 'guyantools.wallpaper-engine';
        await install(host, provider);
        await host.enablePlugin(provider);
        const contribution = provider + '/controls';
        await vi.waitFor(async () => expect((await read()).providers[0]?.key).toBe(contribution), {
          timeout: 5000,
        });
        const initial = await read();
        expect(initial.cards).toEqual([]);
        expect(initial).not.toHaveProperty('desktopPositions');
        const pending = host.desktopControl(123, {
          op: 'wait',
          generation: initial.generation,
          revision: initial.revision,
        });
        const add: DesktopAction = { key: 'add-extension', text: contribution };
        const note = await apply(initial, add);
        expect((await pending).revision).toBe(note.revision);
        expect(note.cards[0].card.kind).toBe('plugin');
        expect(note.cards[0].card.plugin?.key).toBe(contribution);
        await expect(apply(initial, add)).rejects.toThrow('DESKTOP_STALE');
        await expect(apply(note, { key: 'remove', card: note.selected })).rejects.toThrow(
          'DESKTOP_CONFIRM_REQUIRED'
        );
        const renamed = await apply(note, {
          key: 'rename',
          card: note.selected,
          text: '主应用修改',
        });
        expect(renamed.cards[0].card.title).toBe('主应用修改');
        await host.executePluginCommand(id, id + '.toggle');
        await vi.waitFor(async () => expect((await read()).showing).toBe(false), { timeout: 3000 });
        const again = await apply(await read(), { key: 'toggle' });
        const empty = await apply(again, { key: 'remove', card: note.selected, confirmed: true });
        const wall = await apply(empty, add);
        expect(wall.cards[0].card.plugin?.key).toBe(contribution);
        await measure('wallpaper');
        const both = await apply(await read(), add);
        expect(both.cards[0].card.plugin?.instanceId).not.toBe(
          both.cards[1].card.plugin?.instanceId
        );
        await measure('two-hosted-cards');
        expect(host.listNativeRuntimes()).toHaveLength(1);
        await host.stopNativeRuntime(id);
        expect(storage.get('layout.v1')).toMatchObject({
          cards: [{ kind: 'plugin' }, { kind: 'plugin' }],
        });
        expect(storage.has('desktop-icons-session.v1')).toBe(false);
        await read(true);
        await expect(apply(both, add)).rejects.toThrow('DESKTOP_STALE');
        await vi.waitFor(async () =>
          expect((await read()).cards.map((row) => row.card.plugin?.instanceId)).toEqual(
            both.cards.map((row) => row.card.plugin?.instanceId)
          )
        );

        // Seed only mapped folders in this in-memory profile. This exercises
        // the actual native pipe, watcher and save path without taking over Explorer.
        await host.stopNativeRuntime(id);
        const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-box-order-'));
        const small = path.join(folder, 'a.txt');
        const large = path.join(folder, 'z.md');
        try {
          await fs.writeFile(small, 'a');
          await fs.writeFile(large, 'more');
          const cards = both.cards.map(({ card }, index): DesktopCard => ({
            ...card,
            title: '映射目录 ' + index,
            kind: 'folder',
            plugin: undefined,
            pos: { ...card.pos, width: 352, height: 296 },
            folder,
          }));
          storage.set('layout.v1', { ...(storage.get('layout.v1') as object), cards });
          const target = cards[0].id;
          await read(true);
          await vi.waitFor(async () => {
            expect((await read()).cards.map((row) => row.samples)).toEqual([
              ['a.txt', 'z.md'], ['a.txt', 'z.md'],
            ]);
          }, { timeout: 8000 });
          const list = await apply(await read(), { key: 'box-view', card: target, value: 1 });
          const ordered = await apply(list, { key: 'box-order', card: target, value: 5 });
          expect(ordered.cards[0]).toMatchObject({
            card: { listView: true, fileOrder: 'size' }, samples: ['z.md', 'a.txt'],
          });
          expect(ordered.cards[1]).toMatchObject({
            card: { listView: false }, samples: ['a.txt', 'z.md'],
          });
          expect(ordered.cards[0].card.clickThrough).toBe(false);
          if (process.env.GUYANTOOLS_TEST_DESKTOP_CARDS === '1') {
            const { promisify } = await import('node:util');
            const { execFile } = await import('node:child_process');
            const pid = host.listNativeRuntimes().find((item) => item.pluginId === id)?.pid;
            const { x, y } = ordered.cards[0].bounds;
            const file = path.resolve(
              __dirname,
              '../../../../native_apps/apps/desktop-widgets/tests/windows_cards.py'
            );
            await promisify(execFile)(
              'python',
              [file, String(pid), 'box-input', String(x), String(y)],
              { windowsHide: true, timeout: 15000 }
            );
            await vi.waitFor(async () => {
              const result = await read();
              expect(result.cards[0].card).toMatchObject({
                title: '资料123',
                pos: { width: 296, height: 268 },
              });
              expect(result.cards[1].card).toMatchObject({
                title: cards[1].title,
                pos: { width: 352, height: 296 },
              });
            });
            await measure('two-mapped-folders');
          }
          const colored = await apply(await read(), {
            key: 'custom-color', card: target, text: '#39f',
          });
          const transparent = await apply(colored, {
            key: 'box-click-through', card: target, value: 1,
          });
          expect(transparent.cards[0].card).toMatchObject({
            clickThrough: true, look: { customColor: '#3399FF' },
          });
          expect(transparent.cards[1].card).toMatchObject({ clickThrough: false, look: null });
          await fs.writeFile(small, 'now larger');
          await vi.waitFor(async () => expect((await read()).cards[0].samples).toEqual(['a.txt', 'z.md']),
            { timeout: 8000 });
          await host.stopNativeRuntime(id);
          await read(true);
          await vi.waitFor(async () => {
            const restored = await read();
            expect(restored.cards[0]).toMatchObject({
              card: {
                listView: true, fileOrder: 'size', clickThrough: true, look: { customColor: '#3399FF' },
              },
              samples: ['a.txt', 'z.md'],
            });
            expect(restored.cards[1].card.fileOrder).toBeUndefined();
            if (process.env.GUYANTOOLS_TEST_DESKTOP_CARDS === '1') {
              expect(restored.cards[0].card).toMatchObject({
                title: '资料123',
                pos: { width: 296, height: 268 },
              });
            }
          }, { timeout: 8000 });
          const interactive = await apply(await read(), {
            key: 'box-click-through', card: target, value: 0,
          });
          expect(interactive.cards[0].card.clickThrough).toBe(false);
          expect(storage.has('desktop-icons-session.v1')).toBe(false);
        } finally {
          await host.stopNativeRuntime(id);
          await fs.rm(small, { force: true });
          await fs.rm(large, { force: true });
          await fs.rmdir(folder);
        }
      } finally {
        await host.dispose();
      }
    }, process.env.GUYANTOOLS_TEST_IDLE_SECONDS ? 120000 : 95000);

    it('restores desktop-widgets without opening settings or starting a second process', async () => {
      const { PluginHost } = await import('./index');
      const host = new PluginHost();
      const id = 'guyantools.desktop-widgets';
      let pid: number | undefined;
      const titles = () => desktopTitles(pid, 'titles');
      const state = new Map<string, unknown>();
      vi.spyOn(host['nativeServices'], 'request').mockImplementation(
        async (_, __, channel, data) => {
          const { key, value } = data as { key: string; value: unknown };
          if (channel === 'storage.get') return state.get(key) ?? null;
          if (channel === 'storage.set') state.set(key, value);
          return null;
        }
      );
      try {
        await host['registerBuiltinDesktopWidgets']();
        expect(host['registry'].get(id)?.installSource).toMatchObject({ type: 'builtin' });
        await host.enablePlugin(id);
        await host.runStartupPlugins();
        const [runtime] = host.listNativeRuntimes();
        expect(runtime).toMatchObject({ pluginId: id, startedOnStartup: true });
        pid = runtime.pid;
        expect(pid).toBeGreaterThan(0);
        await vi.waitFor(
          async () => {
            expect(await titles()).toEqual([]);
            expect(state.has('backups.v1')).toBe(true);
          },
          { timeout: 8000 }
        );
        await host.openNativeWindow(id);
        await vi.waitFor(async () => expect(await titles()).toContain('桌面组件 · GuYanTools'));
        await host.executePluginCommand(id, id + '.refresh');
        await host.executePluginCommand(id, id + '.toggle');
        await vi.waitFor(async () => expect(await titles()).toEqual(['桌面组件 · GuYanTools']));
        await host.executePluginCommand(id, id + '.toggle');
        await vi.waitFor(async () => expect(await titles()).toEqual(['桌面组件 · GuYanTools']));
        expect(host.listNativeRuntimes().map((item) => item.pid)).toEqual([runtime.pid]);
        expect(state.has('undo.v1')).toBe(false);
        await expect(host.disablePlugin(id)).rejects.toThrow('内置桌面组件不能停用');
        await expect(host.uninstallPlugin(id)).rejects.toThrow('内置桌面组件不能卸载');
        await host.stopNativeRuntime(id);
        await vi.waitFor(async () => expect(await titles()).toHaveLength(0));
      } finally {
        await host.dispose();
      }
    }, 30000);

    it.runIf(process.env.GUYANTOOLS_TEST_DESKTOP_CARDS === '1')(
      'creates, folds and restores a desktop-widgets card owned by Explorer with isolated storage',
      async () => {
        const { PluginHost } = await import('./index');
        const { promisify } = await import('node:util');
        const { execFile } = await import('node:child_process');
        const host = new PluginHost();
        const id = 'guyantools.desktop-widgets';
        const state = new Map<string, unknown>();
        const probe = async (operation: string) => {
          const pid = host.listNativeRuntimes()[0]?.pid;
          expect(pid).toBeGreaterThan(0);
          const file = path.resolve(__dirname, '../../../../native_apps/apps/desktop-widgets/tests/windows_cards.py');
          await promisify(execFile)('python', [file, String(pid), operation], {
            windowsHide: true, timeout: 12_000,
          });
        };
        vi.spyOn(host['nativeServices'], 'request').mockImplementation(async (_, __, channel, data) => {
          const { key, value } = data as { key: string; value: unknown };
          if (channel === 'storage.get') return state.get(key) ?? null;
          if (channel === 'storage.set') state.set(key, value);
          if (channel === 'storage.delete') state.delete(key);
          return null;
        });
        try {
          await host['registerBuiltinDesktopWidgets']();
          expect(host['registry'].get(id)?.installSource).toMatchObject({ type: 'builtin' });
          await host.enablePlugin(id);
          await install(host, 'guyantools.wallpaper-engine');
          await host.enablePlugin('guyantools.wallpaper-engine');
          await host.executeWidgetCommand(id, 'settings', 'desktop-settings', 'action', {
            colSpan: 4,
            rowSpan: 2,
          });
          await vi.waitFor(() => expect(state.has('backups.v1')).toBe(true), { timeout: 8000 });
          await probe('create');
          await host.executePluginCommand(id, id + '.toggle');
          await probe('hidden');
          await host.executePluginCommand(id, id + '.toggle');
          await probe('restored');
          await host.stopNativeRuntime(id);
          expect(state.get('layout.v1')).toMatchObject({
            cards: [{ kind: 'plugin', folded: true }],
          });
          await host.openNativeWindow(id);
          await probe('restored');
          await probe('expand');
          await expect(host.disablePlugin(id)).rejects.toThrow('内置桌面组件不能停用');
          await expect(host.uninstallPlugin(id)).rejects.toThrow('内置桌面组件不能卸载');
          await host.stopNativeRuntime(id);
          expect(state.get('layout.v1')).toMatchObject({
            cards: [{ kind: 'plugin', folded: false }],
          });
          expect(state.has('desktop-icons-session.v1')).toBe(false);
          expect(host.listNativeRuntimes()).toHaveLength(0);
        } finally {
          await host.dispose();
        }
      }, 45_000
    );

    it.each(['desktop-lyrics', 'lyric-island', 'desktop-widgets', 'text-editor', 'image-viewer'])(
      'opens, hides, restores and reopens %s',
      async (app) => {
        const { PluginHost } = await import('./index');
        const { listVisibleWindowsNative } = await import('@guyantools/core');
        const id = 'guyantools.' + app;
        const host = new PluginHost();
        if (app === 'desktop-widgets') {
          // Use only in-memory defaults. This test never requests a file operation.
          vi.spyOn(host['nativeServices'], 'request').mockResolvedValue(null);
        }
        if (app === 'lyric-island') {
          // Keep this lifecycle test offline even if the user is playing music.
          vi.spyOn(host['nativeServices'], 'request').mockImplementation(async (_, __, channel) =>
            channel === 'storage.get' ? { online: false } : null
          );
        }
        const visible = async () => {
          if (app === 'desktop-widgets' || app === 'desktop-lyrics') {
            // A developer may already have the same .exe running. Inspect just
            // the runtime launched by this isolated host, including after reopen.
            const pid = host.listNativeRuntimes().find((item) => item.pluginId === id)?.pid;
            const titles = await desktopTitles(pid, app === 'desktop-lyrics' ? 'lyrics' : 'titles');
            return titles.length > 0;
          }
          return (JSON.parse(await listVisibleWindowsNative()) as { processName?: string | null }[]).some(
            (window) => window.processName?.toLowerCase() === app + '.exe'
          );
        };
        const waitVisibility = (shown: boolean) =>
          vi.waitFor(async () => expect(await visible()).toBe(shown), {
            timeout: 8000,
            interval: 100,
          });
        const control = (action: 'show' | 'hide' | 'focus' | 'close') =>
          host.controlNativeWindow(123, id, action);
        try {
          await install(host, id);
          host.bindMainWindow({
            webContents: { id: 123, send: vi.fn(), isDestroyed: () => false },
          } as unknown as BrowserWindow);
          await expect(control('show')).rejects.toThrow('NATIVE_TOOL_UNAVAILABLE');
          await host.enablePlugin(id);
          expect(host.listNativeRuntimes()).toHaveLength(0);
          if (app === 'lyric-island') {
            const card = host.listContributions().widgets.find((w) => w.pluginId === id)!;
            expect(card.contribution).toMatchObject({ id: 'settings', actionId: id + '.open' });
            const size = card.contribution.size!;
            await expect(
              host.executeWidgetCommand(id, 'settings', 'island-card', 'load', size)
            ).rejects.toThrow('Widget action unavailable');
            expect(host.listNativeRuntimes()).toHaveLength(0);
            await expect(
              host.executeWidgetCommand(id, 'settings', 'island-card', 'action', size)
            ).resolves.toMatchObject({ accepted: true });
            await waitVisibility(true);
          }
          await expect(host.controlNativeWindow(456, id, 'show')).rejects.toThrow(
            'NATIVE_WINDOW_ACTION_INVALID'
          );
          await Promise.all([control('show'), control('focus')]);
          await waitVisibility(true);
          const first = host.listNativeRuntimes();
          expect(first).toHaveLength(1);
          expect(first[0].state).toBe('visible');
          const settings = app === 'desktop-widgets';
          const material =
            (settings || app === 'desktop-lyrics') &&
            process.env.GUYANTOOLS_TEST_DESKTOP_MATERIAL === '1';
          if (material) {
            await verifyDesktopMaterial(first[0].pid!, false, false, settings);
            for (const [mode, surfaceMode] of [
              ['light', 'acrylic'],
              ['dark', 'acrylic'],
              ['dark', 'normal'],
              ['dark', 'acrylic'],
            ] as const) {
              host['nativeRuntimes'].broadcast('theme.changed', {
                mode,
                surfaceMode,
                tokensVersion: '1.0.0',
                tokenSnapshotId: 'test',
              });
              await verifyDesktopMaterial(
                first[0].pid!,
                mode === 'dark',
                surfaceMode === 'acrylic',
                settings
              );
            }
          }
          host['nativeRuntimes'].broadcast('theme.changed', {
            mode: 'dark',
            tokensVersion: '1.0.0',
            tokenSnapshotId: 'test',
          });
          await control('hide');
          await waitVisibility(false);
          await host.executePluginCommand(id, id + '.open');
          await waitVisibility(true);
          if (material) await verifyDesktopMaterial(first[0].pid!, true, true, settings);
          expect(host.listNativeRuntimes()[0].generation).toBe(first[0].generation);
          await control('close');
          await vi.waitFor(() => expect(host.listNativeRuntimes()).toHaveLength(0), {
            timeout: 5000,
          });
          await control('show');
          await waitVisibility(true);
          expect(host.listNativeRuntimes()[0].generation).toBeGreaterThan(first[0].generation);
          await host.disablePlugin(id);
          await waitVisibility(false);
          await expect(control('show')).rejects.toThrow('NATIVE_TOOL_UNAVAILABLE');
        } finally {
          await host.dispose();
        }
      },
      40000
    );
  }
);
