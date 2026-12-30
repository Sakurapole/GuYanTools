import { webContents, type BrowserWindow } from 'electron';
import { UtilityWorkerHost } from './utility_worker_host';
import { PluginCommandRouter } from './command_router';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
    const openHostDevTools = vi.fn();
    const inspectElement = vi.fn();
    const mainWindow = {
      id: 1,
      webContents: { openDevTools: openHostDevTools, inspectElement, getZoomFactor: () => 1.25 },
    } as unknown as BrowserWindow;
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
    router.openPageDevTools(mainWindow, 'other.plugin', 'main', { x: 60, y: 80 });
    router.openPageDevTools(mainWindow, 'example.plugin', 'other');
    expect(openDevTools).not.toHaveBeenCalled();
    expect(openHostDevTools).toHaveBeenCalledTimes(2);
    expect(openHostDevTools).toHaveBeenCalledWith({ mode: 'detach' });
    expect(inspectElement).toHaveBeenCalledExactlyOnceWith(75, 100);

    router.openPageDevTools(mainWindow, 'example.plugin', 'main', { x: 60, y: 80 });
    expect(openDevTools).toHaveBeenCalledWith({ mode: 'detach' });
    expect(openHostDevTools).toHaveBeenCalledTimes(2);
    expect(inspectElement).toHaveBeenCalledTimes(1);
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
      runtimeContextByWebContentsId: new Map(),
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
      getAssetMetadata: vi.fn(), readWorkingAsset: vi.fn(), saveWorkingAsset: vi.fn(), saveDerivedContent: vi.fn(),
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
          surfaceMode: 'normal',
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

    expect(router.isTaskManager(mainWindow, 999)).toBe(false);
    expect(router.isTaskManager(mainWindow, view.webContents.id)).toBe(true);
    router.finishHostOverlay(mainWindow, view.webContents.id);
    expect(router.isTaskManager(mainWindow, view.webContents.id)).toBe(false);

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
      getAssetMetadata: vi.fn(), readWorkingAsset: vi.fn(), saveWorkingAsset: vi.fn(), saveDerivedContent: vi.fn(),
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
    const onRuntimeDisposed = vi.fn();
    const router = Object.assign(Object.create(PluginRuntimeRouter.prototype), {
      runtimeContextByWebContentsId: new Map([704, 705, 706].map((id) => [id, {}])),
      registeredCommandsByRuntimeId: new Map(), registeredCapabilitiesByRuntimeId: new Map(),
      onRuntimeDisposed, pendingCommands: new Map(),
      knowledgeMountedByWindowId: new Map([[mainWindow.id, views]]),
    }) as PluginRuntimeRouter;
    for (const [id, pluginId] of [[704, 'plugin-a'], [705, 'plugin-a'], [706, 'plugin-b']] as const) {
      knowledgeEditorSessions.bind(id, {
        pageHandle: String(id), assetHandle: String(id), pluginId, editorId: 'e',
        pageId: 'editor', formatId: 'format', fileName: 'a', mimeType: 'application/json',
        readOnly: true, currentVersion: 1, capabilities: ['open'],
      }, {
        getAssetMetadata: vi.fn(), readWorkingAsset: vi.fn(), saveWorkingAsset: vi.fn(), saveDerivedContent: vi.fn(),
        exportFile: vi.fn(), setDirty: vi.fn(), setReady: vi.fn(),
      });
    }

    await router.unmountKnowledgeEditorsForPlugin(mainWindow, 'plugin-a');

    expect([...views.keys()]).toEqual(['c']);
    expect(onRuntimeDisposed.mock.calls).toEqual([[704], [705]]);
    expect(a.webContents.close).toHaveBeenCalledOnce();
    expect(b.webContents.close).toHaveBeenCalledOnce();
    expect(c.webContents.close).not.toHaveBeenCalled();
    expect(() => knowledgeEditorSessions.getContext(704)).toThrow('KNOWLEDGE_EDITOR_SESSION_REQUIRED');
    expect(knowledgeEditorSessions.getContext(706).assetHandle).toBe('706');
    for (const id of [705, 706]) knowledgeEditorSessions.revoke(id);
  });
});

describe('PluginRuntimeRouter shutdown', () => {
  it.each([false, true])('closes the UI page when parent destroyed = %s', async destroyed => {
    const view = { webContents: { id: 831, isDestroyed: () => false, close: vi.fn() } };
    const mainWindow = { id: 84, isDestroyed: () => destroyed, contentView: { removeChildView: vi.fn() } };
    const onRuntimeDisposed = vi.fn();
    const router = Object.assign(Object.create(PluginRuntimeRouter.prototype), {
      runtimeContextByWebContentsId: new Map([831].map((id) => [id, {}])),
      registeredCommandsByRuntimeId: new Map(), registeredCapabilitiesByRuntimeId: new Map(),
      onRuntimeDisposed,
      mountedByWindowId: new Map([[mainWindow.id, { mainWindow, view, pluginId: 'plugin-one' }]]),
      demand: new Map(),
      idleCheckTimer: undefined,
      hostOverlayByWindowId: new Map(), knowledgeMountedByWindowId: new Map(), workerViewsByPluginId: new Map(),
      utilityWorkers: { list: (): never[] => [] },
      pendingWorkerReady: new Map(), pendingCommands: new Map(),
    }) as unknown as PluginRuntimeRouter;

    await router.stopAll();
    await router.stopAll();

    expect(onRuntimeDisposed.mock.calls).toEqual([[831]]);
    expect(mainWindow.contentView.removeChildView).toHaveBeenCalledTimes(destroyed ? 0 : 1);
    expect(view.webContents.close).toHaveBeenCalledOnce();
  });
});

vi.mock('electron', () => ({
  app: undefined,
  webContents: { fromId: vi.fn() },
  BrowserWindow: class {},
  WebContentsView: class {},
}));

describe('runtime command transport', () => {
  const pluginId = 'example.plugin';
  const commandId = pluginId + '.run';
  const runtimeId = 81;
  function setup() {
    vi.useFakeTimers();
    const onDisposed = vi.fn();
    const utility = new UtilityWorkerHost({} as never);
    const router = new PluginRuntimeRouter(
      {} as never,
      '',
      () => 0,
      undefined,
      undefined,
      utility,
      undefined,
      onDisposed
    );
    const context = { pluginId };
    const send = vi.fn();
    vi.mocked(webContents.fromId).mockReturnValue({ send, isDestroyed: () => false } as never);
    router['runtimeContextByWebContentsId'].set(runtimeId, context as never);
    router.registerCommandRuntime(runtimeId, commandId);
    const abort = new AbortController();
    const execution = { signal: abort.signal, reportProgress: vi.fn() };
    return { router, utility, onDisposed, send, execution, abort, context };
  }
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('routes progress only from the bound runtime and releases the abort listener on success', async () => {
    const { router, execution, send, abort } = setup();
    const remove = vi.spyOn(abort.signal, 'removeEventListener');
    const pending = router.invokeCommand(pluginId, commandId, 123, execution);
    const { requestId } = send.mock.calls[0][1];
    router.reportCommandProgress(runtimeId + 1, requestId, { progress: 10 });
    router.reportCommandProgress(runtimeId, requestId, { progress: 101 });
    router.reportCommandProgress(runtimeId, requestId, { progress: 25 });
    router.resolveCommandResult(runtimeId + 1, { requestId, ok: true, result: 1 });
    router.resolveCommandResult(runtimeId, { requestId, ok: true, result: 2 });
    await expect(pending).resolves.toBe(2);
    router.reportCommandProgress(runtimeId, requestId, { progress: 50 });
    abort.abort();
    expect(remove).toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
    expect(execution.reportProgress.mock.calls).toEqual([[{ progress: 25 }]]);
    await router.stopAll();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes the command router deadline through to a browser runtime', async () => {
    const { router, send } = setup();
    const commands = new PluginCommandRouter();
    commands.register(
      pluginId,
      { id: commandId, title: 'Run', timeoutMs: 15000 },
      (payload, execution) => router.invokeCommand(pluginId, commandId, payload, execution)
    );
    const pending = commands.execute(pluginId, commandId, 'abc');
    const { requestId } = send.mock.calls[0][1];
    const check = expect(pending).rejects.toThrow('PLUGIN_COMMAND_TIMEOUT');
    await vi.advanceTimersByTimeAsync(10001);
    expect(send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(4999);
    await check;
    expect(send).toHaveBeenLastCalledWith('plugin-runtime:command:cancel', { requestId });
    expect(router['pendingCommands'].size).toBe(0);
    await router.stopAll();
  });

  it('skips pre-cancelled work, cleans failed sends, and cancels direct calls after 10 seconds', async () => {
    const { router, send, abort, execution } = setup();
    abort.abort();
    await expect(router.invokeCommand(pluginId, commandId, null, execution)).rejects.toMatchObject({
      code: 'JOB_CANCELLED',
    });
    expect(send).not.toHaveBeenCalled();
    send.mockImplementationOnce(() => {
      throw new Error('closed');
    });
    await expect(router.invokeCommand(pluginId, commandId)).rejects.toThrow('closed');
    expect(router['pendingCommands'].size).toBe(0);
    const check = expect(router.invokeCommand(pluginId, commandId)).rejects.toThrow(
      'PLUGIN_COMMAND_TIMEOUT'
    );
    await vi.advanceTimersByTimeAsync(10000);
    await check;
    expect(send.mock.calls.at(-1)?.[0]).toBe('plugin-runtime:command:cancel');
    await router.stopAll();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('disposes a lost runtime once and rejects its pending requests', async () => {
    const { router, execution, onDisposed } = setup();
    const pending = router.invokeCommand(pluginId, commandId, null, execution);
    vi.mocked(webContents.fromId).mockReturnValue(null);
    router.broadcastTheme({});
    router.broadcastTheme({});
    await expect(pending).rejects.toThrow('PLUGIN_RUNTIME_UNAVAILABLE');
    await router.stopAll();
    expect(onDisposed.mock.calls).toEqual([[runtimeId]]);
    expect(router['registeredCommandsByRuntimeId'].size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels one browser request while a sibling keeps running', async () => {
    const { router, send, onDisposed } = setup();
    const commands = new PluginCommandRouter();
    commands.register(
      pluginId,
      { id: commandId, title: 'Run', cancellable: true },
      (payload, execution) => router.invokeCommand(pluginId, commandId, payload, execution)
    );
    const abort = new AbortController();
    const onProgress = vi.fn();
    const first = commands.execute(pluginId, commandId, 'first', {
      signal: abort.signal,
      onProgress,
    });
    const second = commands.execute(pluginId, commandId, 'second', { onProgress });
    const [firstId, secondId] = send.mock.calls.map(([, body]) => body.requestId);
    abort.abort();
    await expect(first).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
    expect(send).toHaveBeenLastCalledWith('plugin-runtime:command:cancel', { requestId: firstId });
    router.reportCommandProgress(runtimeId, firstId, { progress: 100 });
    router.resolveCommandResult(runtimeId, { requestId: firstId, ok: true, result: 'late' });
    router.reportCommandProgress(runtimeId, secondId, { progress: 80 });
    router.resolveCommandResult(runtimeId, { requestId: secondId, ok: true, result: 'ok' });
    await expect(second).resolves.toMatchObject({ result: 'ok' });
    expect(onProgress.mock.calls).toEqual([[{ progress: 80 }]]);
    await router.stopAll();
    expect(onDisposed.mock.calls).toEqual([[runtimeId]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('routes utility progress and cancellation to the same port and drops late results', async () => {
    const { router, utility, context, execution, abort, onDisposed } = setup();
    router['registeredCommandsByRuntimeId'].clear();
    const port = { postMessage: vi.fn() };
    const pendingCommands = new Map();
    utility['workers'].set(pluginId, {
      pluginId,
      runtimeId: -2,
      context,
      port,
      pendingCommands,
      commands: new Set([commandId]),
      process: { kill: vi.fn() },
    } as never);
    const pending = router.invokeCommand(pluginId, commandId, null, execution);
    const { requestId } = port.postMessage.mock.calls[0][0];
    const message = { type: 'command:progress', requestId, update: { progress: 20 } };
    const receive = (data: unknown, target = port) =>
      utility['handleInvoke'](target as never, context as never, data);
    await receive(message, { postMessage: vi.fn() });
    await receive(message);
    abort.abort();
    await expect(pending).rejects.toMatchObject({ code: 'JOB_CANCELLED' });
    expect(port.postMessage).toHaveBeenLastCalledWith({ type: 'command:cancel', requestId });
    await receive(message);
    await receive({ type: 'command:result', requestId, ok: true, result: 123 });
    expect(execution.reportProgress.mock.calls).toEqual([[{ progress: 20 }]]);
    expect(pendingCommands.size).toBe(0);
    await router.stopWorker(pluginId);
    utility['onWorkerExit'](pluginId, -2);
    expect(onDisposed.mock.calls).toEqual([[-2]]);
    await router.stopAll();
  });
});

describe('runtime inventory and worker suspension', () => {
  it('includes widgets, UI pages and utility processes, filters by plugin, and tolerates an exiting process', async () => {
    const utility = new UtilityWorkerHost({} as never);
    const router = new PluginRuntimeRouter({} as never, '', () => 0, undefined, undefined, utility);
    const pluginId = 'demo.plugin';
    const context = { pluginId, pageId: '__widget__:stats', widget: { instanceId: 'one' } };
    router.registerWidgetRuntime(121, context as never);
    router['runtimeContextByWebContentsId'].set(122, {
      pluginId: 'other',
      pageId: 'home',
    } as never);
    vi.mocked(webContents.fromId).mockImplementation(
      (id) =>
        ({
          isDestroyed: () => false,
          getOSProcessId: () => {
            if (id === 122) throw Error('closed');
            return 400;
          },
        }) as never
    );
    utility['workers'].set(pluginId, {
      pluginId,
      runtimeId: -3,
      context: { pluginId, pageId: '__worker__' },
      process: { pid: 500, kill: vi.fn() },
      pendingCommands: new Map(),
    } as never);
    expect(router.hasActivePages(pluginId)).toBe(true);
    expect(router.isWorkerLoaded(pluginId)).toBe(true);
    expect(router.listRuntimeInventory(pluginId)).toMatchObject([
      { runtimeId: 121, kind: 'widget', pid: 400 },
      { runtimeId: -3, kind: 'utility', pid: 500 },
    ]);
    expect(router.listRuntimeInventory('other')).toMatchObject([{ runtimeId: 122, kind: 'page' }]);
    await router.suspendWorker(pluginId);
    expect(router.isWorkerLoaded(pluginId)).toBe(false);
    expect(router.hasActivePages(pluginId)).toBe(true);
    router.unregisterWidgetRuntime(121);
    expect(router.hasActivePages(pluginId)).toBe(false);
    expect(router.hasActivePages('other')).toBe(true);
    await router.stopAll();
  });
  it('preserves the startup error and cancels the ready timeout for only the failing worker', () => {
    const router = new PluginRuntimeRouter({} as never, '', () => 0);
    const reject = vi.fn();
    const timer = setTimeout(() => {}, 5000);
    router['pendingWorkerReady'].set(123, { resolve: vi.fn(), reject, timer });
    const error = new Error('PLUGIN_COMMAND_NOT_DECLARED');
    router.rejectWorkerStartup(124, error);
    expect(reject).not.toHaveBeenCalled();
    router.rejectWorkerStartup(123, error);
    expect(reject).toHaveBeenCalledExactlyOnceWith(error);
    expect(router['pendingWorkerReady'].has(123)).toBe(false);
  });

  it('tracks worker readiness separately from pages and ignores destroyed views', async () => {
    const router = new PluginRuntimeRouter({} as never, '', () => 0);
    const pluginId = 'demo.plugin';
    const worker = { id: 123, isDestroyed: () => false, getOSProcessId: () => 501, close: vi.fn() };
    vi.mocked(webContents.fromId).mockImplementation((id) =>
      id === 123 ? (worker as never) : null
    );
    router['workerViewsByPluginId'].set(pluginId, {
      pluginId,
      kind: 'browser',
      view: { webContents: worker },
    } as never);
    router['runtimeContextByWebContentsId'].set(123, { pluginId, pageId: '__worker__' } as never);
    router['runtimeContextByWebContentsId'].set(124, { pluginId, pageId: 'expired' } as never);
    router['pendingWorkerReady'].set(123, {
      resolve: vi.fn(),
      reject: vi.fn(),
      timer: setTimeout(() => {}, 5000),
    });
    expect(router.isWorkerLoaded(pluginId)).toBe(false);
    expect(router.getRemoteWorker(pluginId)).toBeUndefined();
    router.markWorkerReady(123);
    const context = router.getRuntimeContext(123)!;
    context.permissions = [];
    expect(router.getRemoteWorker(pluginId)).toBeUndefined();
    context.permissions = ['ui.contribute'];
    expect(router.getRemoteWorker(pluginId)).toBe(worker);
    expect(router.isWorkerLoaded(pluginId)).toBe(true);
    expect(router.hasActivePages(pluginId)).toBe(false);
    expect(router.listRuntimeInventory()).toMatchObject([
      { runtimeId: 123, kind: 'worker', pid: 501 },
    ]);
    await router.suspendWorker(pluginId);
    await router.suspendWorker(pluginId);
    expect(worker.close).toHaveBeenCalledOnce();
    expect(router.getRemoteWorker(pluginId)).toBeUndefined();
    expect(router.isWorkerLoaded(pluginId)).toBe(false);
    await router.stopAll();
  });
});
