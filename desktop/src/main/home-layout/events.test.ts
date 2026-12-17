import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { registerHomeLayoutIpcHandlers } from './ipc';
import { onPluginDomainEvent, type PluginDomainEvent } from '../plugin-host/domain_events';

const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
const db = {
  createHomeWidget: vi.fn(),
  updateHomeWidget: vi.fn(),
  deleteHomeWidget: vi.fn(),
  deleteHomeCategory: vi.fn(),
  getHomeLayoutMetadata: vi.fn(),
  importHomeLayout: vi.fn(),
};
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, fn: () => Promise<unknown>) => handlers.set(name, fn) },
}));
vi.mock('../../core/database', () => ({ dbManager: { getDatabase: () => db } }));
vi.mock('../home-profile/ipc', () => ({ getActiveHomeWorkspaceKey: async () => 'one' }));
const invoke = (name: string, ...args: unknown[]) =>
  handlers.get('home-layout:' + name)!(null, ...args);
const widget = {
  id: 'i',
  categoryId: 'cat',
  sourceType: 'plugin',
  colSpan: 2,
  rowSpan: 2,
  widgetConfig: JSON.stringify({ pluginId: 'a', widgetId: 'panel', secret: 'private' }),
};
const layout = { categories: [{ widgets: [widget] }] };
const events: PluginDomainEvent[] = [];
let off: () => void;
beforeAll(registerHomeLayoutIpcHandlers);
beforeEach(() => {
  db.getHomeLayoutMetadata.mockResolvedValue(layout);
  off = onPluginDomainEvent((event) => events.push(event));
});
afterEach(() => {
  off();
  events.length = 0;
});

it('uses the saved plugin owner, workspace, instance and actual sizes', async () => {
  db.createHomeWidget.mockResolvedValue(widget);
  await invoke('create-widget', { widgetConfig: { pluginId: 'b' } });
  db.updateHomeWidget
    .mockResolvedValueOnce(widget)
    .mockResolvedValueOnce({ ...widget, colSpan: 3 });
  await invoke('update-widget', 'i', { colSpan: 2, label: 'private' });
  await invoke('update-widget', 'i', { colSpan: 3 });
  await invoke('delete-widget', 'i');
  const scope = { pluginId: 'a', workspaceKey: 'one' };
  const id = { widgetId: 'panel', instanceId: 'i' };
  expect(events).toEqual([
    { ...scope, name: 'widget.created', data: { ...id, colSpan: 2, rowSpan: 2 } },
    { ...scope, name: 'widget.resized', data: { ...id, colSpan: 3, rowSpan: 2 } },
    { ...scope, name: 'widget.deleted', data: id },
  ]);
});

it('diffs responsive imports, ignores builtins and skips failed writes', async () => {
  db.importHomeLayout.mockResolvedValue({
    categories: [
      {
        widgets: [
          { ...widget, responsiveSizes: JSON.stringify({ wide: { colSpan: 4, rowSpan: 2 } }) },
          { ...widget, id: 'j', sourceType: 'builtin' },
          { ...widget, id: '/private' },
        ],
      },
    ],
  });
  await invoke('import-layout', { categories: [] });
  db.deleteHomeWidget.mockRejectedValueOnce(new Error('denied'));
  await expect(invoke('delete-widget', 'i')).rejects.toThrow('denied');
  await invoke('delete-category', 'cat');
  expect(events.map((event) => event.name)).toEqual(['widget.resized', 'widget.deleted']);
});

it('lets edits succeed without guessing the owner if layout metadata is unavailable', async () => {
  db.getHomeLayoutMetadata.mockRejectedValueOnce(new Error('unavailable'));
  db.updateHomeWidget.mockResolvedValueOnce(widget);
  await expect(invoke('update-widget', 'i', { colSpan: 2 })).resolves.toEqual(widget);
  expect(events).toEqual([]);
});
