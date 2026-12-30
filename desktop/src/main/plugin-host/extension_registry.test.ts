import { describe, it, expect, vi } from 'vitest';
import {
  PLUGIN_EXTENSION_LOCATIONS,
  type PluginExtensionContribution,
  type PluginCommandContribution,
  type PluginWidgetContribution,
  type PluginExtensionContext,
} from '@guyantools/plugin-sdk';
import { PluginExtensionRegistry } from './extension_registry';

function plugin(id = 'a') {
  const commandId = id + '.run';
  const commands: PluginCommandContribution[] = [{ id: commandId, title: 'Run' }];
  const extensions: PluginExtensionContribution[] = [
    { id: 'go', location: 'toolbar', title: 'Go', commandId },
  ];
  const widgets: PluginWidgetContribution[] = [];
  const permissions = ['ui.contribute', 'commands.execute', 'system.notifications'];
  return {
    enabled: true,
    status: 'enabled',
    approvedPermissions: [...permissions],
    manifest: { id, displayName: id, permissions, contributes: { commands, extensions, widgets } },
  };
}
function setup() {
  const a = plugin();
  const b = plugin('b');
  const records = [b, a];
  const invoke = vi.fn();
  let workspace = 'one';
  const registry = new PluginExtensionRegistry({
    listPlugins: () => records,
    getWorkspaceKey: () => workspace,
    invoke,
  });
  return {
    registry,
    invoke,
    a,
    b,
    records,
    change: () => {
      workspace = 'two';
    },
  };
}
describe('PluginExtensionRegistry', () => {
  it('resolves every surface with host-owned, qualified actions and no command or payload in the listing', async () => {
    const { registry, invoke, a, b } = setup();
    b.enabled = false;
    a.approvedPermissions.push('ui.main-window');
    a.manifest.permissions.push('ui.main-window');
    for (const location of PLUGIN_EXTENSION_LOCATIONS) {
      a.manifest.contributes.extensions[0].location = location;
      expect(registry.list(location)).toEqual([
        { pluginId: 'a', pluginName: 'a', id: 'go', title: 'Go', location, order: 0 },
      ]);
      await registry.execute('a', 'go', location);
      expect(invoke).toHaveBeenLastCalledWith(
        'a',
        'a.run',
        location === 'main.floating' ? 'main-window' : 'menu'
      );
    }
  });
  it('checks the grant, current visibility and ownership before each floating action', async () => {
    const a = plugin();
    const invoke = vi.fn();
    let visible = true;
    const registry = new PluginExtensionRegistry({
      listPlugins: () => [a],
      getWorkspaceKey: () => '',
      invoke,
      showMainWindowItem: () => visible,
    });
    const entry = a.manifest.contributes.extensions[0];
    entry.location = 'main.floating';
    entry.icon = 'scan-line';
    entry.position = { mode: 'absolute', x: 420, y: 96 };
    a.manifest.permissions.push('ui.main-window');
    a.manifest.contributes.commands[0].visibility = 'main-window';
    const list = () => registry.list('main.floating');
    const run = () => registry.execute('a', entry.id, 'main.floating');
    expect(list()).toEqual([]);
    await expect(run()).rejects.toThrow('UNAVAILABLE');
    a.approvedPermissions.push('ui.main-window');
    expect(list()).toMatchObject([
      { pluginId: 'a', id: 'go', icon: 'scan-line', position: { mode: 'absolute', x: 420, y: 96 } },
    ]);
    await run();
    expect(invoke).toHaveBeenCalledWith('a', 'a.run', 'main-window');
    visible = false;
    expect(list()).toEqual([]);
    await expect(run()).rejects.toThrow('UNAVAILABLE');
    visible = true;
    a.approvedPermissions.pop();
    await expect(run()).rejects.toThrow('UNAVAILABLE');
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('sends only declared events and rejects stale or unsafe UI responses', async () => {
    const { registry, a, invoke } = setup();
    a.manifest.permissions.push('ui.main-window');
    a.approvedPermissions.push('ui.main-window');
    const root = { id: 1, tag: 'button', text: '0', events: { click: 7 } };
    Object.assign(a.manifest.contributes.extensions[0], {
      location: 'main.floating',
      content: { root },
    });
    a.manifest.contributes.commands[0].resultType = 'object';
    const event = { nodeId: 1, name: 'click' as const, bindingId: 7 };
    const run = (input = event) => registry.execute('a', 'go', 'main.floating', {}, input);
    await expect(run({ ...event, bindingId: 8 })).rejects.toThrow('inactive binding');
    await expect(run({ ...event, nodeId: 2 })).rejects.toThrow('inactive binding');
    await expect(run(Object.assign({ commandId: 'a.other' }, event))).rejects.toThrow(
      'EVENT_INVALID'
    );
    expect(invoke).not.toHaveBeenCalled();
    const reply = { root: { ...root, text: '1' } };
    invoke.mockResolvedValueOnce(reply);
    await expect(run()).resolves.toEqual(reply);
    expect(invoke).toHaveBeenCalledWith('a', 'a.run', 'main-window', { extensionId: 'go', event });
    invoke.mockResolvedValueOnce({ root: { ...root, tag: 'script' } });
    await expect(run()).rejects.toThrow();
    invoke.mockResolvedValueOnce({ root: { ...root, events: { click: 10 } } });
    await expect(run()).rejects.toThrow('inactive binding');
    invoke.mockImplementationOnce(() => {
      a.enabled = false;
      return reply;
    });
    await expect(run()).rejects.toThrow('UNAVAILABLE');
  });
  it('orders collisions deterministically and removes disabled, updated or uninstalled entries immediately', async () => {
    const { registry, a, b, records } = setup();
    expect(registry.list('toolbar').map((i) => i.pluginId)).toEqual(['a', 'b']);
    b.manifest.contributes.extensions[0].order = -2;
    expect(registry.list('toolbar').map((i) => i.pluginId)).toEqual(['b', 'a']);
    a.enabled = false;
    b.manifest.contributes.extensions[0].location = 'tray';
    expect(registry.list('toolbar')).toEqual([]);
    await expect(registry.execute('a', 'go', 'toolbar')).rejects.toThrow();
    await expect(registry.execute('b', 'go', 'toolbar')).rejects.toThrow();
    records.length = 0;
    expect(registry.list('tray')).toEqual([]);
  });
  it('rechecks conditions and workspace at execution, rejecting arbitrary fields and raw selection data', async () => {
    const { registry, a, b, invoke, change } = setup();
    b.enabled = false;
    const ext = a.manifest.contributes.extensions[0];
    ext.location = 'file.preview';
    ext.when = "source == 'extension' && workspaceKey == 'one' && resource.extension == 'png'";
    const context: PluginExtensionContext = {
      resource: { origin: 'local', kind: 'image', extension: 'png' },
    };
    expect(registry.list('file.preview')).toEqual([]);
    expect(registry.list('file.preview', context)).toHaveLength(1);
    for (const forged of [
      { workspaceKey: 'one' },
      { source: 'app' },
      { resource: { ...context.resource, path: 'private' } },
      { selection: { count: 1, text: 'secret' } },
    ]) {
      await expect(
        registry.execute('a', 'go', 'file.preview', forged as PluginExtensionContext)
      ).rejects.toThrow();
    }
    change();
    await expect(registry.execute('a', 'go', 'file.preview', context)).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });
  it('rejects unapproved or undeclared permissions, private commands, foreign commands, and required input', async () => {
    const { registry, a, b, invoke } = setup();
    b.enabled = false;
    const { commands, extensions } = a.manifest.contributes;
    extensions[0].location = 'notification';
    for (const grants of [a.approvedPermissions, a.manifest.permissions]) {
      const grant = grants.pop()!;
      expect(registry.list('notification')).toEqual([]);
      await expect(registry.execute('a', 'go', 'notification')).rejects.toThrow();
      grants.push(grant);
    }
    commands[0].visibility = 'internal';
    expect(registry.list('notification')).toEqual([]);
    commands[0].visibility = 'public';
    commands[0].arguments = [{ name: 'input', type: 'string', required: true }];
    expect(registry.list('notification')).toEqual([]);
    commands[0].arguments = [];
    commands[0].id = extensions[0].commandId = 'b.run';
    await expect(registry.execute('a', 'go', 'notification')).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });
  it('maps the reserved sidebar and settings widget targets without running data commands', async () => {
    const { registry, a, invoke } = setup();
    a.manifest.contributes.commands[0].visibility = 'widget';
    for (const [target, location] of [
      ['sidebar', 'sidebar.left'],
      ['settings', 'settings'],
    ] as const) {
      a.manifest.contributes.widgets = [
        { id: 'info', title: 'Info', target, actionId: 'a.run', actionLabel: 'Open' },
        { id: 'read', target, title: 'Read', dataCommandId: 'a.run' },
      ];
      const items = registry.list(location);
      expect(items).toHaveLength(1);
      expect(items[0].title).toBe('Open');
      await registry.execute('a', items[0].id, location);
      expect(invoke).toHaveBeenLastCalledWith('a', 'a.run', 'widget');
    }
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
