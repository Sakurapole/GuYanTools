import { expect, it, vi } from 'vitest';
import { createPluginMock } from '../src/testing';

it('simulates storage mutations, reversible permissions and disposal in isolation', async () => {
  const mock = createPluginMock({ permissions: ['storage.self'], pluginId: 'a' });
  const other = createPluginMock({ permissions: ['storage.self'] });
  const listener = vi.fn();
  const off = mock.api.events.on('plugin.stateChanged', listener);
  const value = { secret: 'do not log' };
  await mock.api.storage.set('private', value);
  value.secret = 'changed';
  expect(await mock.api.storage.get('private')).toEqual({ secret: 'do not log' });
  expect(await other.api.storage.get('private')).toBeUndefined();
  mock.setPermission('storage.self', false);
  await expect(mock.api.storage.get('private')).rejects.toThrow('PLUGIN_PERMISSION_DENIED');
  expect(mock.emit('plugin.stateChanged', {})).toBe(false);
  mock.setPermission('storage.self', true);
  await mock.api.storage.batch([
    { type: 'set', key: 'next', value: 2 },
    { type: 'delete', key: 'private' },
  ]);
  expect(await mock.api.storage.keys()).toEqual(['next']);
  expect(listener).toHaveBeenCalledTimes(2);
  off();
  mock.emit('plugin.stateChanged', {});
  expect(listener).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(mock.calls)).not.toMatch(/private|secret|do not log/);
  mock.dispose();
  other.dispose();
  await expect(mock.api.getContext()).rejects.toThrow('DISPOSED');
});
it('delivers typed widget and theme changes and rejects invalid sizes', async () => {
  const mock = createPluginMock({
    permissions: ['ui.contribute'],
    widget: { widgetId: 'w', instanceId: 'i', colSpan: 4, rowSpan: 2 },
  });
  const changed = vi.fn(),
    theme = vi.fn();
  mock.api.ui.onThemeChanged(theme);
  mock.api.events.on('widget.resized', changed);
  mock.setTheme('dark');
  expect(theme).toHaveBeenCalledWith(expect.objectContaining({ mode: 'dark' }));
  expect((await mock.api.ui.getTheme()).mode).toBe('dark');
  expect(() => mock.resize(0, 2)).toThrow();
  expect(mock.resize(6, 4)).toBe(true);
  expect(changed.mock.calls[0][0].data.colSpan).toBe(6);
  expect((await mock.api.getContext()).widget?.rowSpan).toBe(4);
  mock.dispose();
});
it('runs local commands, reports failures and keeps a bounded redacted history', async () => {
  const mock = createPluginMock({ permissions: ['commands.execute', 'network.fetch'] });
  await mock.api.commands.register('example.playground.add', (n) => Number(n) + 1);
  expect(await mock.api.commands.execute('example.playground.add', 2)).toEqual({
    accepted: true,
    result: 3,
  });
  await mock.api.commands.register('example.playground.fail', () => {
    throw Error('private message');
  });
  await expect(mock.api.commands.execute('example.playground.fail')).rejects.toThrow();
  expect(mock.calls.at(-1)?.outcome).toBe('failed');
  await expect(mock.api.network.fetch({ url: 'https://private.example/' })).rejects.toThrow(
    'UNSUPPORTED'
  );
  expect(JSON.stringify(mock.calls)).not.toContain('private');
  for (let i = 0; i < 104; i++) await mock.api.getContext();
  expect(mock.calls).toHaveLength(100);
  expect(mock.calls.every((c) => c.durationMs >= 0)).toBe(true);
  mock.clearCalls();
  expect(mock.calls).toEqual([]);
  mock.dispose();
});
it('keeps per-instance settings separate', async () => {
  const mock = createPluginMock({ permissions: ['settings.self'] });
  const scope = { kind: 'widget', instanceId: 'a' } as const;
  await mock.api.settings.set('volume', 44, scope);
  expect(await mock.api.settings.get('volume', scope)).toBe(44);
  expect(await mock.api.settings.get('volume', { ...scope, instanceId: 'b' })).toBeUndefined();
  await mock.api.settings.reset('volume', scope);
  expect(await mock.api.settings.list(scope)).toEqual({});
  mock.dispose();
});
