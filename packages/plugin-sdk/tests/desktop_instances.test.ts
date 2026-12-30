import { describe, it, expect, vi } from 'vitest';
import {
  createPluginMock,
  isDesktopCardView,
  isDesktopRequest,
  validateDesktopWidgetContributions,
  type PluginDesktopRequest,
  type PluginDesktopChange,
} from '../src/index';

describe('desktop cards', () => {
  it('binds data and button commands to the owner, rendering mode and widget scope', () => {
    const row = {
      id: 'status',
      title: 'Status',
      render: 'card',
      dataCommandId: 'demo.status',
      actionId: 'demo.act',
      card: { textLabel: 'Title', actions: [{ id: 'activate', label: 'Activate' }] },
    };
    const commands = [row.dataCommandId, row.actionId].map((id) => ({
      id,
      title: id,
      visibility: 'widget' as const,
      resultType: 'object' as const,
    }));
    const grants = ['ui.contribute', 'commands.execute'];
    const check = (item: unknown, owner = 'demo', native = false) =>
      validateDesktopWidgetContributions(
        [item],
        native ? [...grants, 'ui.native-window'] : grants,
        native ? [{ id: 'panel', role: 'desktop-widget' }] : undefined,
        owner,
        commands
      );
    expect(() => check(row)).not.toThrow();
    expect(() => check({ ...row, windowId: 'panel' }, 'demo', true)).not.toThrow();
    expect(() => check(row, 'demo', true)).toThrow('windowId');
    expect(() => check(row, 'another')).toThrow('widget command');
    for (const patch of [
      { entry: 'dist/worker.js' },
      { alwaysOnTop: true },
      { windowId: 'other' },
      { render: 'declarative' },
      { card: { actions: [...row.card.actions, ...row.card.actions] } },
      { card: { textLabel: ' ' } },
      { card: { ...row.card, html: '<div>' } },
      { title: 'a\nb' },
      { title: 'a'.repeat(33) },
      { actionId: undefined },
      { dataCommandId: undefined },
      { dataCommandId: undefined, card: { ...row.card, initial: { refreshAfterMs: 1000 } } },
    ])
      expect(() => check({ ...row, ...patch })).toThrow();
    for (const patch of [{ visibility: 'public' as const }, { resultType: 'void' as const }])
      expect(() =>
        validateDesktopWidgetContributions(
          [row],
          grants,
          undefined,
          'demo',
          commands.map((c) => ({ ...c, ...patch }))
        )
      ).toThrow('widget command');
  });

  it('only accepts bounded plain views and owner-relative instance operations', () => {
    expect(
      isDesktopCardView({
        value: '70%',
        rows: [{ label: 'Used', value: '7', progress: 70 }],
        refreshAfterMs: 1000,
      })
    ).toBe(true);
    for (const invalid of [
      null,
      [],
      { message: null },
      { value: 'x'.repeat(65) },
      { progress: 101 },
      { progress: 1.1 },
      { refreshAfterMs: 999 },
      { body: 'x'.repeat(3001) },
      { rows: [{ value: 'a' }] },
      { rows: Array(7).fill({ label: 'a', value: 'b' }) },
      { entry: 'remote.js' },
      { commandId: 'x' },
    ])
      expect(isDesktopCardView(invalid)).toBe(false);
    const request = { op: 'update', instanceId: 'card-1' };
    expect(
      isDesktopRequest({
        ...request,
        patch: { bounds: { x: 1, height: 190 }, appearance: { customColor: null, opacity: 30 } },
      })
    ).toBe(true);
    for (const patch of [
      {},
      { visible: null },
      { title: ' ' },
      { text: 'x'.repeat(1501) },
      { bounds: { width: 0 } },
      { bounds: { y: -1 } },
      { appearance: { opacity: 29 } },
      { appearance: { radius: 31 } },
      { appearance: { customColor: '#bad' } },
      { monitor: 'other' },
      { instanceId: 'card-2' },
    ])
      expect(isDesktopRequest({ ...request, patch })).toBe(false);
    expect(isDesktopRequest({ op: 'list', pluginId: 'x' })).toBe(false);
    expect(isDesktopRequest({ op: 'pin', widgetId: 'other/widget' })).toBe(false);
    expect(isDesktopRequest({ op: 'get', instanceId: '../card' })).toBe(false);
  });

  it('uses the same permission and event contract in the offline transport', async () => {
    const requests: PluginDesktopRequest[] = [];
    const mock = createPluginMock({
      permissions: ['ui.contribute'],
      desktop: (q) => {
        requests.push(q);
        return [];
      },
    });
    const { desktop } = mock.api;
    const changed = vi.fn();
    const instanceId = 'card-1';
    const off = desktop.onChanged(changed);
    await desktop.list();
    await desktop.get(instanceId);
    await desktop.publish(instanceId, { value: 'v' });
    await desktop.refresh(instanceId);
    await expect(desktop.pin('sample')).rejects.toThrow('PLUGIN_PERMISSION_DENIED');
    mock.setPermission('desktop.instances.manage', true);
    await desktop.pin('sample');
    await desktop.update(instanceId, { locked: true });
    await desktop.setAppearance(instanceId, { radius: 6 });
    await desktop.setBounds(instanceId, { width: 370 });
    await desktop.setVisible(instanceId, false);
    await desktop.unpin(instanceId);
    expect(requests).toEqual([
      { op: 'list' },
      { op: 'get', instanceId },
      { op: 'publish', instanceId, view: { value: 'v' } },
      { op: 'refresh', instanceId },
      { op: 'pin', widgetId: 'sample' },
      ...[
        { locked: true },
        { appearance: { radius: 6 } },
        { bounds: { width: 370 } },
        { visible: false },
      ].map((patch) => ({ op: 'update', instanceId, patch })),
      { op: 'unpin', instanceId },
    ]);
    const change: PluginDesktopChange = { kind: 'removed', instanceId, widgetId: 'sample' };
    mock.emit('desktop.instance', change);
    expect(changed).toHaveBeenCalledWith(change);
    off();
    mock.emit('desktop.instance', change);
    expect(changed).toHaveBeenCalledOnce();
    mock.setPermission('ui.contribute', false);
    await expect(desktop.list()).rejects.toThrow('PLUGIN_PERMISSION_DENIED');
    mock.dispose();
  });
});
