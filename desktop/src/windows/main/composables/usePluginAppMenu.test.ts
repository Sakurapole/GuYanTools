import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginContributionsSummary, PluginPageDescriptor } from '@/contracts/plugin_host';

const { notifyError } = vi.hoisted(() => ({ notifyError: vi.fn() }));
vi.mock('./useInAppNotification', () => ({ notifyError }));

import { usePluginAppMenu } from './usePluginAppMenu';

const summary: PluginContributionsSummary = {
  pages: [],
  widgets: [],
  desktopWidgets: [],
  commands: [],
  shortcuts: [],
  backgroundTasks: [],
  menus: [
    {
      pluginId: 'plugin.one',
      contribution: { id: 'app-entry', title: 'App action', target: 'app', commandId: 'app-run' },
    },
    {
      pluginId: 'plugin.one',
      contribution: {
        id: 'context-entry',
        title: 'Context action',
        target: 'context',
        commandId: 'context-run',
      },
    },
  ],
};

const page: PluginPageDescriptor = {
  pluginId: 'plugin.one',
  pageId: 'main',
  title: 'Reader',
  routePath: '/custom/reader',
  trustLevel: 'sandboxed',
};
const readerWindow = {
  pluginId: page.pluginId,
  pluginName: 'Reader',
  contribution: { id: 'reader-window', title: 'Reader window', pageId: page.pageId },
};

describe('plugin app menu', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    notifyError.mockClear();
  });

  it('lists only registered destinations, matching windows by both plugin and page', async () => {
    const contributions: PluginContributionsSummary = {
      ...summary,
      pages: [
        { ...page, openMode: 'both' },
        { ...page, pluginId: 'plugin.two' },
        { ...page, pageId: 'settings', title: 'Settings', openMode: 'main' },
        { ...page, pageId: 'player', title: 'Player', openMode: 'window' },
        { ...page, pageId: 'unavailable', openMode: 'window' },
      ],
      windows: [
        readerWindow,
        { ...readerWindow, contribution: { id: 'mini', title: 'Mini player', pageId: 'player' } },
        { ...readerWindow, contribution: { id: 'other', title: 'Hidden', pageId: 'hidden' } },
      ],
    };
    vi.stubGlobal('window', {
      pluginHostApi: { listContributions: async () => contributions },
    });
    const menu = usePluginAppMenu();
    await menu.open();
    expect(
      menu.pages.value.map(({ page, title, mode, windowId }) => [
        page.pluginId,
        title,
        mode,
        windowId,
      ])
    ).toEqual([
      ['plugin.one', 'Reader', 'both', 'reader-window'],
      ['plugin.two', 'Reader', 'main', undefined],
      ['plugin.one', 'Settings', 'main', undefined],
      ['plugin.one', 'Mini player', 'window', 'mini'],
    ]);
    expect(menu.items.value).toEqual([summary.menus[0]]);
  });

  it('opens the selected destination once, including windows bound to legacy pages', async () => {
    const openPluginWindow = vi.fn();
    const navigate = vi.fn();
    vi.stubGlobal('window', {
      pluginHostApi: {
        listContributions: async () => ({ ...summary, pages: [page], windows: [readerWindow] }),
        openPluginWindow,
      },
    });
    const menu = usePluginAppMenu();
    await menu.open();
    const [entry] = menu.pages.value;
    expect(entry.mode).toBe('both');
    await menu.openPage(entry, 'main', navigate);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(page);
    expect(menu.visible.value).toBe(false);
    await menu.open();
    await menu.openPage(entry, 'window', navigate);
    expect(openPluginWindow).not.toHaveBeenCalled();
    await menu.openPage(menu.pages.value[0], 'window', navigate);
    expect(openPluginWindow).toHaveBeenCalledExactlyOnceWith('plugin.one', 'reader-window');
    expect(navigate).toHaveBeenCalledOnce();
    expect(menu.pages.value).toEqual([]);
  });

  it('sends navigation to the main renderer and releases overlay focus before opening windows', async () => {
    const overlay = { dispatch: vi.fn(), finish: vi.fn() };
    const navigate = vi.fn();
    const openPluginWindow = vi.fn();
    vi.stubGlobal('window', {
      pluginHostApi: {
        listContributions: async () => ({ ...summary, pages: [page], windows: [readerWindow] }),
        openPluginWindow,
      },
    });
    const menu = usePluginAppMenu();
    await menu.open();
    await menu.openPage(menu.pages.value[0], 'main', navigate, overlay);
    expect(overlay.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: 'activate-tab',
      url: page.routePath,
    });
    expect(navigate).not.toHaveBeenCalled();
    await menu.open();
    await menu.openPage(menu.pages.value[0], 'window', navigate, overlay);
    expect(overlay.finish).toHaveBeenCalledBefore(openPluginWindow);
    expect(openPluginWindow).toHaveBeenCalledExactlyOnceWith('plugin.one', 'reader-window');
  });

  it('lists app contributions and routes selection through the host', async () => {
    const executePluginCommand = vi.fn(async () => ({ accepted: true }));
    vi.stubGlobal('window', {
      pluginHostApi: { listContributions: async () => summary, executePluginCommand },
    });
    const menu = usePluginAppMenu();
    await menu.open();
    expect(menu.items.value.map((item) => item.contribution.title)).toEqual(['App action']);
    await menu.execute(menu.items.value[0]);
    expect(executePluginCommand).toHaveBeenCalledWith('plugin.one', 'app-run');
    expect(menu.visible.value).toBe(false);
  });

  it('removes stale actions on a subsequent open after plugin disable', async () => {
    const listContributions = vi
      .fn()
      .mockResolvedValueOnce(summary)
      .mockResolvedValueOnce({ ...summary, menus: [] });
    vi.stubGlobal('window', {
      pluginHostApi: { listContributions, executePluginCommand: vi.fn() },
    });
    const menu = usePluginAppMenu();
    await menu.open();
    expect(menu.items.value).toHaveLength(1);
    menu.close();
    await menu.open();
    expect(menu.items.value).toEqual([]);
  });
});

it('filters by the active workspace, dispatches the menu ID and never downgrades on error', async () => {
  const executePluginCommand = vi.fn();
  const executeMenuCommand = vi.fn().mockRejectedValue(new Error('disabled'));
  const menus = [
    'workspaceKey == "work"',
    'resource.kind == "image"',
    'source == "context"',
    'bad.key',
  ].map((when, i) => ({
    pluginId: 'demo',
    contribution: {
      id: 'entry' + i,
      target: 'app',
      title: 'App action',
      commandId: 'demo.run',
      when,
    },
  }));
  vi.stubGlobal('window', {
    homeProfileApi: { getActiveProfileKey: async () => 'work' },
    pluginHostApi: {
      listContributions: async () => ({ ...summary, menus }),
      executeMenuCommand,
      executePluginCommand,
    },
  });
  const menu = usePluginAppMenu();
  await menu.open();
  expect(menu.items.value).toEqual([menus[0]]);
  const item = menu.items.value[0];
  await menu.execute(item);
  await menu.execute(item);
  expect(executeMenuCommand).toHaveBeenCalledExactlyOnceWith('demo', 'entry0', {
    source: 'app',
    workspaceKey: 'work',
  });
  expect(executePluginCommand).not.toHaveBeenCalled();
  expect(notifyError).toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('drops app actions and releases the listener when contributions change', async () => {
  let changed!: () => void;
  const unsubscribe = vi.fn();
  const executeMenuCommand = vi.fn();
  vi.stubGlobal('window', {
    pluginHostApi: {
      listContributions: async () => summary,
      executeMenuCommand,
      onContributionsChanged: (cb: () => void) => {
        changed = cb;
        return unsubscribe;
      },
    },
  });
  const menu = usePluginAppMenu();
  await menu.open();
  const item = menu.items.value[0];
  changed();
  await menu.execute(item);
  expect(executeMenuCommand).not.toHaveBeenCalled();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(menu.items.value).toEqual([]);
  vi.unstubAllGlobals();
});
