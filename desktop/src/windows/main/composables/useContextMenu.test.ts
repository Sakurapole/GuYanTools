import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginContributionsSummary } from '@/contracts/plugin_host';

vi.mock('./useInAppNotification', () => ({ notifyError: vi.fn() }));

import {
  fileMenuSelection,
  knowledgeMenuSelection,
  textMenuSelection,
  useContextMenu,
  type MenuSelection,
} from './useContextMenu';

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
      contribution: {
        id: 'context-entry',
        title: 'Run plugin',
        target: 'context',
        commandId: 'run',
      },
    },
    {
      pluginId: 'plugin.one',
      contribution: { id: 'app-entry', title: 'App action', target: 'app', commandId: 'app-run' },
    },
  ],
};

describe('global context menu plugin contributions', () => {
  beforeEach(() => {
    useContextMenu().close();
    vi.unstubAllGlobals();
  });

  it('adds context contributions and dispatches through the plugin host API', async () => {
    const executePluginCommand = vi.fn(async () => ({ accepted: true }));
    vi.stubGlobal('window', {
      pluginHostApi: { listContributions: async () => summary, executePluginCommand },
    });
    const menu = useContextMenu();
    menu.open(20, 30, [{ id: 'built-in', label: 'Built in' }]);
    await vi.waitFor(() => expect(menu.items.value).toHaveLength(2));
    expect(menu.items.value[0].id).toBe('built-in');
    const pluginEntry = menu.items.value[1].children?.[0];
    expect(pluginEntry?.label).toBe('Run plugin');
    pluginEntry?.action?.();
    expect(executePluginCommand).toHaveBeenCalledWith('plugin.one', 'run');
  });

  it('does not append a stale response after the menu closes', async () => {
    let resolveContributions!: (value: typeof summary) => void;
    vi.stubGlobal('window', {
      pluginHostApi: {
        listContributions: () =>
          new Promise<typeof summary>((resolve) => {
            resolveContributions = resolve;
          }),
        executePluginCommand: vi.fn(),
      },
    });
    const menu = useContextMenu();
    menu.open(20, 30, [{ id: 'built-in', label: 'Built in' }]);
    menu.close();
    resolveContributions(summary);
    await Promise.resolve();
    expect(menu.items.value).toEqual([]);
    expect(menu.visible.value).toBe(false);
  });
});

describe('context menu selection adapters', () => {
  const entry = {
    name: 'Photo.PNG',
    path: 'private/Photo.PNG',
    isDir: false,
    size: 42,
    modifiedAt: 123,
    source: 'local',
  };
  const local = () => fileMenuSelection('local', () => [entry]);
  const menu = useContextMenu();
  beforeEach(() => {
    menu.close();
    vi.unstubAllGlobals();
  });
  const contributions: PluginContributionsSummary['menus'] = [
    {
      pluginId: 'demo',
      contribution: {
        id: 'enhance',
        target: 'context',
        title: 'Enhance',
        commandId: 'demo.run',
        when: 'resource.kind == "image"',
        input: 'file',
      },
    },
    {
      pluginId: 'demo',
      contribution: {
        id: 'audio',
        target: 'context',
        title: 'Audio',
        commandId: 'demo.run',
        when: 'resource.kind == "video"',
      },
    },
    {
      pluginId: 'demo',
      contribution: {
        id: 'ftp',
        target: 'context',
        title: 'FTP',
        commandId: 'demo.run',
        when: 'resource.origin == "ftp"',
      },
    },
    {
      pluginId: 'demo',
      contribution: {
        id: 'translate',
        target: 'context',
        title: 'Translate',
        commandId: 'demo.run',
        when: 'selection.hasText',
        input: 'text',
      },
    },
    {
      pluginId: 'demo',
      contribution: {
        id: 'summary',
        target: 'context',
        title: 'Summary',
        commandId: 'demo.run',
        when: 'resource.kind == "markdown"',
      },
    },
    {
      pluginId: 'demo',
      contribution: {
        id: 'widget',
        target: 'context',
        title: 'Pause',
        commandId: 'demo.run',
        when: 'widget.widgetId == "music"',
      },
    },
    {
      pluginId: 'other',
      contribution: {
        id: 'foreign',
        target: 'context',
        title: 'Other',
        commandId: 'other.run',
        when: 'widget.widgetId == "music"',
      },
    },
    {
      pluginId: 'demo',
      contribution: {
        id: 'inspect',
        target: 'context',
        title: 'Inspect',
        commandId: 'demo.run',
        when: 'selection.count == 1',
      },
    },
  ];
  async function show(target: MenuSelection, legacy = false) {
    const executeMenuCommand = vi.fn(async () => ({ accepted: true }));
    const executePluginCommand = vi.fn();
    const unsubscribe = vi.fn();
    let changed!: () => void;
    vi.stubGlobal('window', {
      homeProfileApi: { getActiveProfileKey: async () => 'work' },
      pluginHostApi: {
        listContributions: async () => ({ ...summary, menus: contributions }),
        executeMenuCommand: legacy ? undefined : executeMenuCommand,
        executePluginCommand,
        onContributionsChanged: (listener: () => void) => {
          changed = listener;
          return unsubscribe;
        },
      },
    });
    menu.open(0, 0, [], target);
    await Promise.resolve();
    await Promise.resolve();
    const items = menu.items.value[0]?.children ?? [];
    return {
      items,
      labels: items.map((item) => item.label),
      executeMenuCommand,
      executePluginCommand,
      changed,
      unsubscribe,
    };
  }
  it('only fingerprints the selected local file for the explicit file action', async () => {
    const { items, labels, executeMenuCommand } = await show(local());
    expect(labels).toEqual(['Enhance', 'Inspect']);
    expect(executeMenuCommand).not.toHaveBeenCalled();
    await items[0].action?.();
    expect(executeMenuCommand).toHaveBeenCalledWith('demo', 'enhance', {
      source: 'context',
      workspaceKey: 'work',
      selection: { count: 1 },
      resource: {
        origin: 'local',
        kind: 'image',
        extension: 'png',
        fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    });
    await items[1].action?.();
    expect(executeMenuCommand).toHaveBeenLastCalledWith(
      'demo',
      'inspect',
      expect.objectContaining({ resource: { origin: 'local', kind: 'image', extension: 'png' } })
    );
  });
  it('distinguishes FTP, video, directories and multi-select without leaking names', async () => {
    expect((await show(fileMenuSelection('ftp', () => [entry]))).labels).toEqual([
      'FTP',
      'Inspect',
    ]);
    expect(
      (await show(fileMenuSelection('local', () => [{ ...entry, name: 'film.MKV' }]))).labels
    ).toEqual(['Audio', 'Inspect']);
    expect(
      (await show(fileMenuSelection('local', () => [{ ...entry, isDir: true }]))).labels
    ).toEqual(['Inspect']);
    expect((await show(fileMenuSelection('local', () => [entry, entry]))).labels).toEqual([]);
    expect((await show(local(), true)).labels).toEqual([]);
  });
  it('rejects stale file selections and detached actions after plugin disable', async () => {
    let rows = [entry];
    const { items, executeMenuCommand, changed, unsubscribe } = await show(
      fileMenuSelection('local', () => rows)
    );
    rows = [{ ...entry, path: 'other/Photo.PNG' }];
    await items[0].action?.();
    rows = [entry];
    changed();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(menu.items.value).toEqual([]);
    await items[0].action?.();
    expect(executeMenuCommand).not.toHaveBeenCalled();
  });
  it('uses actual Markdown node ID and invalidates a removed page', async () => {
    const node = {
      id: 'page-a',
      nodeType: 'page',
      updatedAt: 'one',
    } as import('@/contracts/knowledge').KnowledgeNode;
    const store: Parameters<typeof knowledgeMenuSelection>[1] = {
      nodes: [node],
      selectedPage: {
        node,
        page: { pageType: 'markdown' },
      } as import('@/contracts/knowledge').KnowledgePageDetail,
      selectedAsset: null,
    };
    const target = knowledgeMenuSelection(node, store, { isConnected: true } as HTMLElement);
    const { labels, items, executeMenuCommand } = await show(target);
    expect(labels).toEqual(['Summary', 'Inspect']);
    await items[0].action?.();
    expect(executeMenuCommand).toHaveBeenCalledWith(
      'demo',
      'summary',
      expect.objectContaining({
        resource: { origin: 'knowledge', kind: 'markdown', extension: 'md', id: 'page-a' },
      })
    );
    store.nodes = [];
    await items[0].action?.();
    expect(executeMenuCommand).toHaveBeenCalledOnce();
  });
  it('only forwards text for explicit requests and rechecks the range', async () => {
    class Field {
      value = 'a secret b';
      selectionStart = 2;
      selectionEnd = 8;
      isConnected = true;
    }
    vi.stubGlobal('HTMLTextAreaElement', Field);
    vi.stubGlobal('HTMLInputElement', class {});
    vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    const field = new Field();
    const target = textMenuSelection({ composedPath: () => [field] } as unknown as MouseEvent)!;
    const { labels, items, executeMenuCommand } = await show(target);
    expect(labels).toEqual(['Translate', 'Inspect']);
    await items[1].action?.();
    expect(executeMenuCommand).toHaveBeenLastCalledWith(
      'demo',
      'inspect',
      expect.objectContaining({ selection: { count: 1, hasText: true } })
    );
    await items[0].action?.();
    expect(executeMenuCommand).toHaveBeenLastCalledWith(
      'demo',
      'translate',
      expect.objectContaining({ selection: { count: 1, hasText: true, text: 'secret' } })
    );
    field.selectionStart = 1;
    await items[0].action?.();
    expect(executeMenuCommand).toHaveBeenCalledTimes(2);
  });
  it('restricts a plugin card to the owner and preserves its instance ID', async () => {
    const widget = { pluginId: 'demo', widgetId: 'music', instanceId: 'second' };
    const { labels, items, executeMenuCommand } = await show({
      metadata: { widget },
      isCurrent: () => true,
    });
    expect(labels).toEqual(['Pause']);
    await items[0].action?.();
    expect(executeMenuCommand).toHaveBeenCalledWith('demo', 'widget', {
      source: 'context',
      workspaceKey: 'work',
      widget,
    });
  });
});
