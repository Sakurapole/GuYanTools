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

  it('skips disabled plugins', () => {
    const all = assembler.listAll([record({ enabled: false, status: 'disabled' })]);
    expect(all.pages).toHaveLength(0);
    expect(all.commands).toHaveLength(0);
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
      { id: 'player', title: 'Player', render: 'remote', target: 'home', remoteUiVersion: 1,
        entry: 'dist/widgets/player.js' },
      { id: 'other', title: 'Other', target: 'sidebar' },
      { id: 'run', title: 'Run', actions: [{ id: 'go', label: 'Go', commandId: 'guyantools.demo.resolve' }] },
    ];
    const ids = () => assembler.listWidgets([plugin]).map(item => item.contribution.id);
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
    const list = () => assembler.listWidgets([first, second]).map(item => item.pluginId);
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
    plugin.manifest.contributes.widgets!.push({ id: 'run', title: 'Run', actionId: 'guyantools.demo.resolve' });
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

  it('namespaces contributions with pluginId', () => {
    const commands = assembler.listCommands([record()]);
    expect(commands[0].pluginId).toBe('guyantools.demo');
    expect(commands[0].contribution.id).toBe('guyantools.demo.resolve');
  });
});
