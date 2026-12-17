import { describe, expect, it, vi } from 'vitest';
import { resolvePluginEntryPath, resolvePluginRuntimeUrl, PluginRuntimeRouter } from './runtime_router';
import type { InstalledPluginRecord, PluginViewportBounds } from '@/contracts/plugin_host';
import { knowledgeEditorSessions } from './knowledge_editor_sessions';

const record = {
  manifest: { id: 'example.plugin' },
  resolvedEntryPaths: {
    ui: 'C:/plugins/example/index.html',
    worker: 'C:/plugins/example/worker.html',
  },
} as InstalledPluginRecord;
const session = {
  pluginId: 'example.plugin',
  rootPath: 'C:/plugins/example',
  uiUrl: 'http://127.0.0.1:5173/index.html',
  workerUrl: 'http://127.0.0.1:5173/worker.html',
  host: '127.0.0.1' as const,
  port: 5173,
  sessionToken: 'a'.repeat(32),
  startedAt: new Date().toISOString(),
};

describe('plugin runtime URL routing', () => {
  it('opens only the requested mounted plugin view', () => {
    const openDevTools = vi.fn();
    const router = Object.assign(Object.create(PluginRuntimeRouter.prototype), {
      mountedByWindowId: new Map([
        [
          1,
          {
            pluginId: 'example.plugin',
            pageId: 'main',
            view: { webContents: { isDestroyed: () => false, openDevTools } },
          },
        ],
      ]),
    }) as PluginRuntimeRouter;
    expect(() => router.openMountedDevTools({ id: 1 } as any, 'other.plugin', 'main')).toThrow(
      'PLUGIN_PAGE_NOT_MOUNTED'
    );
    expect(() => router.openMountedDevTools({ id: 1 } as any, 'example.plugin', 'other')).toThrow(
      'PLUGIN_PAGE_NOT_MOUNTED'
    );
    expect(openDevTools).not.toHaveBeenCalled();
    router.openMountedDevTools({ id: 1 } as any, 'example.plugin', 'main');
    expect(openDevTools).toHaveBeenCalledWith({ mode: 'detach' });
  });
  it('uses dev URLs only for an active session', () => {
    expect(resolvePluginRuntimeUrl(record, session, 'ui')).toBe(session.uiUrl);
    expect(resolvePluginRuntimeUrl(record, null, 'ui')).toBe(
      'file:///C:/plugins/example/index.html'
    );
    expect(resolvePluginRuntimeUrl(record, session, 'worker')).toBe(session.workerUrl);
  });

  it('rejects a plugin without a UI entry before mounting an editor view', () => {
    expect(() => resolvePluginEntryPath({
      ...record,
      resolvedEntryPaths: { ...record.resolvedEntryPaths, ui: undefined },
    } as InstalledPluginRecord, 'ui')).toThrow('Plugin example.plugin does not declare a ui entry');
  });

  it('shows only the active embedded editor and moves it above its sibling', async () => {
    const contentView = { removeChildView: vi.fn(), addChildView: vi.fn() };
    const mainWindow = { id: 22, isDestroyed: () => false, contentView } as any;
    const firstView = {
      setBounds: vi.fn(), setVisible: vi.fn(),
      webContents: { id: 701, isDestroyed: () => false, close: vi.fn() },
    };
    const secondView = {
      setBounds: vi.fn(), setVisible: vi.fn(),
      webContents: { id: 702, isDestroyed: () => false, close: vi.fn() },
    };
    const first = { mainWindow, view: firstView, pluginId: 'example.plugin', pageId: 'editor', mountId: 'mount-a', assetId: 'asset-a', lastActivityAt: 0 };
    const second = { ...first, view: secondView, mountId: 'mount-b', assetId: 'asset-b' };
    const views = new Map([['mount-a', first], ['mount-b', second]]);
    const router = Object.assign(Object.create(PluginRuntimeRouter.prototype), {
      knowledgeMountedByWindowId: new Map([[mainWindow.id, views]]),
      activeKnowledgeMountByWindowId: new Map(),
      hostOverlayByWindowId: new Map(),
    }) as PluginRuntimeRouter;
    const context = {
      pageHandle: 'page-a', assetHandle: 'asset-a', pluginId: 'example.plugin', editorId: 'e',
      pageId: 'editor', formatId: 'format', fileName: 'a', mimeType: 'application/json',
      readOnly: false, currentVersion: 1, capabilities: ['open', 'save'],
    };
    const handlers = {
      readWorkingAsset: vi.fn(), saveWorkingAsset: vi.fn(), saveDerivedContent: vi.fn(),
      exportFile: vi.fn(), setDirty: vi.fn(), setReady: vi.fn(),
    };
    knowledgeEditorSessions.bind(firstView.webContents.id, context, handlers);
    knowledgeEditorSessions.bind(secondView.webContents.id, { ...context, pageHandle: 'page-b', assetHandle: 'asset-b' }, handlers);

    const bounds: PluginViewportBounds = { x: 12, y: 42, width: 800, height: 600 };
    await router.updateKnowledgeEditorView(mainWindow, 'mount-a', bounds, true);
    await router.updateKnowledgeEditorView(mainWindow, 'mount-b', bounds, true);
    expect(firstView.setBounds).toHaveBeenCalledWith(bounds);
    expect(firstView.setVisible).toHaveBeenCalledWith(true);
    expect(firstView.setVisible).toHaveBeenLastCalledWith(false);
    expect(secondView.setVisible).toHaveBeenNthCalledWith(1, false);
    expect(secondView.setVisible).toHaveBeenLastCalledWith(true);
    expect(contentView.removeChildView).toHaveBeenCalledWith(secondView);
    expect(contentView.addChildView).toHaveBeenCalledWith(secondView);
    await router.updateKnowledgeEditorView(mainWindow, 'mount-b', bounds, false);
    expect(secondView.setVisible).toHaveBeenLastCalledWith(false);

    await router.unmountKnowledgeEditor(mainWindow, 'mount-a');
    expect(contentView.removeChildView).toHaveBeenCalledWith(firstView);
    expect(firstView.webContents.close).toHaveBeenCalledOnce();
    expect(views.has('mount-a')).toBe(false);
    expect(views.get('mount-b')).toBe(second);
    expect(() => knowledgeEditorSessions.isDirty(firstView.webContents.id)).toThrow('KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    expect(knowledgeEditorSessions.getContext(secondView.webContents.id).assetHandle).toBe('asset-b');
    knowledgeEditorSessions.revoke(secondView.webContents.id);
  });

  it('detaches a host overlay while retaining its warmed renderer', () => {
    const contentView = { removeChildView: vi.fn() };
    const mainWindow = {
      id: 25,
      isDestroyed: () => false,
      contentView,
      focus: vi.fn(),
      removeListener: vi.fn(),
      webContents: {
        id: 803,
        isDestroyed: () => false,
        send: vi.fn(),
        focus: vi.fn(),
      },
    } as any;
    const view = {
      setVisible: vi.fn(),
      webContents: {
        id: 804,
        isDestroyed: () => false,
        send: vi.fn(),
        close: vi.fn(),
      },
    };
    const mounted = {
      mainWindow,
      view,
      state: {
        kind: 'task-manager',
        panelStyle: {},
        appearance: {
          theme: 'light',
          fontFamily: 'system-default',
          codeFontFamily: 'system-default',
          baseFontSize: 16,
        },
      },
      ready: true,
      attached: true,
      resizeListener: vi.fn(),
    } as any;
    const hostOverlayByWindowId = new Map([[mainWindow.id, mounted]]);
    const router = Object.assign(Object.create(PluginRuntimeRouter.prototype), {
      hostOverlayByWindowId,
    }) as PluginRuntimeRouter;

    router.finishHostOverlay(mainWindow, view.webContents.id);

    expect(contentView.removeChildView).toHaveBeenCalledWith(view);
    expect(view.setVisible).toHaveBeenCalledWith(false);
    expect(mainWindow.webContents.send).toHaveBeenCalledWith('host-overlay:state', null);
    expect(view.webContents.close).not.toHaveBeenCalled();

    expect(hostOverlayByWindowId.has(mainWindow.id)).toBe(true);
    expect(view.webContents.close).not.toHaveBeenCalled();
  });

  it('closes the warmed host overlay when its main window is disposed', () => {
    const contentView = { removeChildView: vi.fn() };
    const mainWindow = {
      id: 26,
      isDestroyed: () => false,
      contentView,
      removeListener: vi.fn(),
    } as any;
    const view = {
      setVisible: vi.fn(),
      webContents: { isDestroyed: () => false, close: vi.fn() },
    };
    const mounted = {
      mainWindow,
      view,
      state: null,
      ready: true,
      attached: true,
      loading: null,
      readyPromise: Promise.resolve(),
      resolveReady: vi.fn(),
      resizeListener: vi.fn(),
    } as any;
    const hostOverlayByWindowId = new Map([[mainWindow.id, mounted]]);
    const router = Object.assign(Object.create(PluginRuntimeRouter.prototype), {
      hostOverlayByWindowId,
    }) as PluginRuntimeRouter;

    router.disposeHostOverlayForWindow(mainWindow);

    expect(hostOverlayByWindowId.has(mainWindow.id)).toBe(false);
    expect(contentView.removeChildView).toHaveBeenCalledWith(view);
    expect(view.setVisible).toHaveBeenCalledWith(false);
    expect(mainWindow.removeListener).toHaveBeenCalledWith('resize', mounted.resizeListener);
    expect(view.webContents.close).toHaveBeenCalledOnce();
  });

  it('returns dirty state only from the host-bound view mount id', () => {
    const mainWindow = { id: 23 } as any;
    const view = { webContents: { id: 703, isDestroyed: () => false } };
    const mounted = { mainWindow, view, pluginId: 'example.plugin', pageId: 'editor', mountId: 'mount-dirty', assetId: 'asset', lastActivityAt: 0 };
    const router = Object.assign(Object.create(PluginRuntimeRouter.prototype), {
      knowledgeMountedByWindowId: new Map([[mainWindow.id, new Map([['mount-dirty', mounted]])]]),
    }) as PluginRuntimeRouter;
    knowledgeEditorSessions.bind(703, {
      pageHandle: 'page', assetHandle: 'asset', pluginId: 'example.plugin', editorId: 'e',
      pageId: 'editor', formatId: 'format', fileName: 'a', mimeType: 'application/json',
      readOnly: false, currentVersion: 1, capabilities: ['open', 'save'],
    }, {
      readWorkingAsset: vi.fn(), saveWorkingAsset: vi.fn(), saveDerivedContent: vi.fn(),
      exportFile: vi.fn(), setDirty: vi.fn(), setReady: vi.fn(),
    });
    void knowledgeEditorSessions.setDirty(703, true);

    expect(router.getKnowledgeEditorDirty(mainWindow, 'mount-dirty')).toBe(true);
    expect(() => router.getKnowledgeEditorDirty(mainWindow, 'other-mount')).toThrow('KNOWLEDGE_EDITOR_VIEW_NOT_MOUNTED');
    knowledgeEditorSessions.revoke(703);
  });

  it('cleans every embedded view owned by a disabled plugin but keeps other plugin views', async () => {
    const mainWindow = { id: 24, isDestroyed: () => false, contentView: { removeChildView: vi.fn() } } as any;
    const createView = (id: number) => ({
      setBounds: vi.fn(), setVisible: vi.fn(),
      webContents: { id, isDestroyed: () => false, close: vi.fn() },
    });
    const a = createView(704);
    const b = createView(705);
    const c = createView(706);
    const mounted = (view: ReturnType<typeof createView>, pluginId: string, mountId: string) => ({
      mainWindow, view, pluginId, pageId: 'editor', mountId, assetId: mountId, lastActivityAt: 0,
    });
    const views = new Map([
      ['a', mounted(a, 'plugin-a', 'a')],
      ['b', mounted(b, 'plugin-a', 'b')],
      ['c', mounted(c, 'plugin-b', 'c')],
    ]);
    const router = Object.assign(Object.create(PluginRuntimeRouter.prototype), {
      knowledgeMountedByWindowId: new Map([[mainWindow.id, views]]),
    }) as PluginRuntimeRouter;
    for (const [id, pluginId] of [[704, 'plugin-a'], [705, 'plugin-a'], [706, 'plugin-b']] as const) {
      knowledgeEditorSessions.bind(id, {
        pageHandle: String(id), assetHandle: String(id), pluginId, editorId: 'e',
        pageId: 'editor', formatId: 'format', fileName: 'a', mimeType: 'application/json',
        readOnly: true, currentVersion: 1, capabilities: ['open'],
      }, {
        readWorkingAsset: vi.fn(), saveWorkingAsset: vi.fn(), saveDerivedContent: vi.fn(),
        exportFile: vi.fn(), setDirty: vi.fn(), setReady: vi.fn(),
      });
    }

    await router.unmountKnowledgeEditorsForPlugin(mainWindow, 'plugin-a');

    expect([...views.keys()]).toEqual(['c']);
    expect(a.webContents.close).toHaveBeenCalledOnce();
    expect(b.webContents.close).toHaveBeenCalledOnce();
    expect(c.webContents.close).not.toHaveBeenCalled();
    expect(() => knowledgeEditorSessions.getContext(704)).toThrow('KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    expect(knowledgeEditorSessions.getContext(706).assetHandle).toBe('706');
    for (const id of [705, 706]) knowledgeEditorSessions.revoke(id);
  });
});
