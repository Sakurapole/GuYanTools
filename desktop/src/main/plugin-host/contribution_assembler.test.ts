import { describe, expect, it } from 'vitest';
import { PluginContributionAssembler } from './contribution_assembler';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';

function record(overrides: Partial<InstalledPluginRecord> = {}): InstalledPluginRecord {
  return {
    manifest: {
      schemaVersion: '1.1',
      id: 'guyantools.demo',
      name: 'demo',
      displayName: 'Demo',
      version: '1.0.0',
      description: '',
      pluginApiVersion: '1.0.0',
      hostVersionRange: '>=1.0.0',
      trustLevel: 'sandboxed',
      runtime: 'hybrid',
      entry: { ui: 'index.html', worker: 'worker.js' },
      permissions: ['ui.contribute'],
      capabilities: [],
      contributes: {
        pages: [{ id: 'home', title: '首页' }],
        windows: [{ id: 'home', title: '独立首页', pageId: 'home' }],
        commands: [{ id: 'guyantools.demo.resolve', title: '解析' }],
        widgets: [{ id: 'status', title: '状态', target: 'home' }],
        menus: [{ id: 'open', title: '打开', target: 'app', commandId: 'guyantools.demo.resolve' }],
        shortcuts: [
          { id: 'open', accelerator: 'CmdOrCtrl+Shift+D', commandId: 'guyantools.demo.resolve' },
        ],
        backgroundTasks: [{ id: 'sync', title: '同步' }],
      },
    },
    enabled: true,
    status: 'enabled',
    installSource: { type: 'local', value: '/tmp/demo' },
    resolvedEntryPaths: { ui: '/tmp/demo/index.html' },
    approvedPermissions: ['ui.contribute'],
    installedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('PluginContributionAssembler', () => {
  const assembler = new PluginContributionAssembler();

  it('assembles all contribution kinds for enabled plugins', () => {
    const all = assembler.listAll([record()]);
    expect(all.pages).toHaveLength(1);
    expect(all.commands).toHaveLength(1);
    expect(all.widgets).toHaveLength(1);
    expect(all.windows).toHaveLength(1);
    expect(all.menus).toHaveLength(1);
    expect(all.shortcuts).toHaveLength(1);
    expect(all.backgroundTasks).toHaveLength(1);
    expect(all.pages[0].routePath).toContain('/plugins/runtime/');
  });

  it('preserves the declared page modes alongside approved windows', () => {
    const plugin = record();
    plugin.manifest.contributes.pages = [
      { id: 'home', title: 'Home', openMode: 'window' },
      { id: 'settings', title: 'Settings', openMode: 'main' },
    ];
    const { pages, windows } = assembler.listAll([plugin]);
    expect(pages.map(({ pageId, openMode }) => [pageId, openMode])).toEqual([
      ['home', 'window'],
      ['settings', 'main'],
    ]);
    expect(windows.map(({ contribution }) => contribution.pageId)).toEqual(['home']);
  });

  it('publishes enabled startup animation contributions with plugin ownership', () => {
    const plugin = record();
    plugin.manifest.contributes.splashAnimations = [
      { id: 'guyantools.demo.orbit', title: 'Orbit', entry: 'dist/splash.html', effect: 'orbit' },
    ];
    plugin.resolvedEntryPaths.splashAnimations = {
      'guyantools.demo.orbit': '/tmp/demo/dist/splash.html',
    };
    expect(assembler.listSplashAnimations([plugin])).toEqual([
      {
        pluginId: 'guyantools.demo',
        pluginName: 'Demo',
        id: 'guyantools.demo.orbit',
        title: 'Orbit',
        entry: 'dist/splash.html',
        effect: 'orbit',
      },
    ]);
  });

  it('requires both approvals for editable splash pages and keeps paths private', () => {
    const plugin = record();
    const id = 'guyantools.demo.editable';
    plugin.manifest.permissions = ['ui.contribute', 'storage.self'];
    plugin.manifest.contributes.splashAnimations = [
      { id, title: 'Custom', entry: 'splash/index.html', editable: true },
    ];
    plugin.resolvedEntryPaths.splashAnimations = { [id]: '/tmp/demo/splash/index.html' };
    expect(assembler.listSplashAnimationSources([plugin])).toHaveLength(0);
    plugin.approvedPermissions = [...plugin.manifest.permissions];
    const [published] = assembler.listSplashAnimations([plugin]);
    expect(published).toMatchObject({ id, editable: true, pluginId: plugin.manifest.id });
    expect(published).not.toHaveProperty('entryPath');
    expect(published).not.toHaveProperty('rootPath');
    plugin.enabled = false;
    expect(assembler.listSplashAnimations([plugin])).toHaveLength(0);
  });

  it('skips disabled plugins', () => {
    const all = assembler.listAll([record({ enabled: false, status: 'disabled' })]);
    expect(all.pages).toHaveLength(0);
    expect(all.commands).toHaveLength(0);
  });

  it('requires every browser permission before exposing an action', () => {
    const plugin = record();
    plugin.manifest.permissions.push(
      'commands.execute',
      'browser.downloads.read',
      'browser.downloads.takeover'
    );
    plugin.manifest.contributes.commands!.push({
      id: 'guyantools.demo.browser',
      title: 'Browser action',
      visibility: 'browser',
    });
    plugin.manifest.contributes.browser = [
      {
        id: 'takeover.download',
        title: 'Take over download',
        trigger: 'downloads.created',
        mode: 'takeover',
        commandId: 'guyantools.demo.browser',
        fields: ['downloadUrl'],
      },
    ];
    plugin.approvedPermissions.push('commands.execute', 'browser.downloads.read');
    expect(assembler.listBrowser([plugin])).toEqual([]);
    plugin.approvedPermissions.push('browser.downloads.takeover');
    expect(assembler.listBrowser([plugin])).toHaveLength(1);
  });

  it('assembles only approved tray contributions and keeps nested command ownership', () => {
    const plugin = record();
    plugin.manifest.permissions.push('ui.tray', 'commands.execute');
    plugin.approvedPermissions.push('ui.tray', 'commands.execute');
    plugin.manifest.contributes.tray = {
      items: [
        {
          kind: 'submenu',
          id: 'tools',
          label: 'Tools',
          items: [
            {
              kind: 'item',
              id: 'resolve',
              label: 'Resolve',
              commandId: 'guyantools.demo.resolve',
            },
          ],
        },
      ],
    };
    expect(assembler.listTray([plugin])).toHaveLength(1);
    plugin.approvedPermissions = ['ui.contribute', 'ui.tray'];
    expect(assembler.listTray([plugin])).toEqual([]);
  });

  it('does not expose built-in knowledge editor host pages as standalone pages', () => {
    const base = record({
      installSource: { type: 'builtin', value: '/builtin/demo' },
      manifest: {
        ...record().manifest,
        contributes: {
          pages: [{ id: 'editor', title: '文本编辑器' }],
          knowledgeEditors: [
            {
              id: 'text',
              title: '文本文件',
              pageId: 'editor',
              workerRequired: false,
              formats: [],
              capabilities: ['open'],
            },
          ],
        },
      },
    });
    expect(assembler.listPages([base])).toEqual([]);
  });
  it('only exposes the DevTools button when the plugin explicitly opts in', () => {
    const base = record();
    expect(assembler.listPages([base])[0].showDevToolsButton).toBe(false);
    expect(
      assembler.listPages([
        {
          ...base,
          manifest: {
            ...base.manifest,
            ui: {
              theme: 'guyantools',
              components: '@guyantools/plugin-ui',
              showDevToolsButton: true,
            },
          },
        },
      ])[0].showDevToolsButton
    ).toBe(true);
  });

  it('requires only UI approval for remote widgets and checks every declarative action', () => {
    const plugin = record();
    plugin.manifest.entry.worker = 'dist/worker.html';
    plugin.manifest.permissions.push('commands.execute');
    plugin.manifest.contributes.widgets = [
      {
        id: 'player',
        title: 'Player',
        render: 'remote',
        target: 'home',
        remoteUiVersion: 1,
        entry: 'dist/widgets/player.js',
      },
      { id: 'other', title: 'Other', target: 'sidebar' },
      {
        id: 'run',
        title: 'Run',
        actions: [{ id: 'go', label: 'Go', commandId: 'guyantools.demo.resolve' }],
      },
    ];
    const ids = () => assembler.listWidgets([plugin]).map((item) => item.contribution.id);
    expect(ids()).toEqual(['player']);
    plugin.approvedPermissions = ['ui.contribute', 'commands.execute'];
    expect(ids()).toEqual(['player', 'run']);
    plugin.approvedPermissions = ['commands.execute'];
    expect(ids()).toEqual([]);
  });

  it('keeps identical widget ids scoped to each plugin and ignores stale invalid registrations', () => {
    const first = record();
    const second = record();
    second.manifest.id = 'guyantools.second';
    const list = () => assembler.listWidgets([first, second]).map((item) => item.pluginId);
    expect(list()).toEqual(['guyantools.demo', 'guyantools.second']);
    const widgets = second.manifest.contributes.widgets!;
    widgets.push(widgets[0]);
    expect(list()).toEqual(['guyantools.demo']);
    widgets.pop();
    Object.assign(widgets[0], { render: 'unknown' });
    expect(list()).toEqual(['guyantools.demo']);
    Object.assign(widgets[0], { render: 'remote', remoteUiVersion: 1, entry: 'dist/card.js' });
    // This record has a JS worker instead of the required sandboxed HTML document.
    expect(list()).toEqual(['guyantools.demo']);
  });

  it('publishes only enabled home widgets with approved command permissions', () => {
    const plugin = record();
    plugin.manifest.permissions.push('commands.execute');
    plugin.manifest.contributes.widgets!.push({
      id: 'run',
      title: 'Run',
      actionId: 'guyantools.demo.resolve',
    });
    const widgets = () => assembler.listWidgets([plugin]);
    expect(widgets().map((w) => w.contribution.id)).toEqual(['status']);
    plugin.approvedPermissions.push('commands.execute');
    expect(widgets().map((w) => w.contribution.id)).toEqual(['status', 'run']);
    expect(widgets()[1]).toMatchObject({ pluginName: 'Demo', pluginId: 'guyantools.demo' });
    plugin.enabled = false;
    expect(widgets()).toEqual([]);
    plugin.enabled = true;
    plugin.approvedPermissions = [];
    expect(widgets()).toEqual([]);
  });

  it('publishes approved desktop widgets and rejects unbound native windows', () => {
    const plugin = record({
      manifest: {
        ...record().manifest,
        permissions: ['ui.contribute', 'ui.native-window'],
        runtime: 'native-ui',
        trustLevel: 'trusted',
        entry: {},
        nativeUi: {
          backend: 'slint',
          protocolVersion: 1,
          tokensVersion: '1.0.0',
          entry: { win32: 'bin/demo.exe' },
          windows: [{ id: 'resources', role: 'desktop-widget' }],
        },
        contributes: {
          desktopWidgets: [
            {
              id: 'resources',
              title: 'Resources',
              render: 'native',
              windowId: 'resources',
              size: { colSpan: 4, rowSpan: 2 },
            },
          ],
        },
      },
      approvedPermissions: ['ui.contribute', 'ui.native-window'],
    });
    expect(assembler.listDesktopWidgets([plugin])).toHaveLength(1);
    expect(
      assembler.listDesktopWidgets([
        { ...plugin, installSource: { type: 'builtin', value: '/resources/legacy' } },
      ])
    ).toEqual([]);
    plugin.approvedPermissions = ['ui.contribute'];
    expect(assembler.listDesktopWidgets([plugin])).toEqual([]);
    plugin.approvedPermissions.push('ui.native-window');
    plugin.manifest.nativeUi!.windows[0].role = 'tool-window';
    expect(assembler.listDesktopWidgets([plugin])).toEqual([]);
  });

  it('namespaces contributions with pluginId', () => {
    const commands = assembler.listCommands([record()]);
    expect(commands[0].pluginId).toBe('guyantools.demo');
    expect(commands[0].contribution.id).toBe('guyantools.demo.resolve');
  });
});
