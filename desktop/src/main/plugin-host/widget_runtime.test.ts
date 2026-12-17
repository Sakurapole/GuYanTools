import { EventEmitter } from 'node:events';
import path from 'node:path';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { BrowserWindow } from 'electron';
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { PluginWidgetRuntime, type PluginWidgetMountInput } from './widget_runtime';

vi.mock('electron', () => ({
  BrowserWindow: class {},
  session: {},
  View: class extends Container {},
  WebContentsView: class extends Container {
    webContents = new Contents();
    constructor(public options: unknown) {
      super();
      views.push(this);
    }
  },
}));

const Container = vi.hoisted(
  () =>
    class {
      addChildView = vi.fn();
      removeChildView = vi.fn();
      setBounds = vi.fn();
      setVisible = vi.fn();
    }
);
let nextId = 0;
class Contents extends EventEmitter {
  id = ++nextId;
  session = Object.assign(new EventEmitter(), {
    webRequest: { onBeforeRequest: vi.fn() },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  });
  setWindowOpenHandler = vi.fn();
  isDestroyed = vi.fn(() => false);
  close = vi.fn(() => {
    this.isDestroyed.mockReturnValue(true);
    this.emit('destroyed');
  });
  loadURL = vi.fn(async (url: string) => load(url));
}
const views: Array<InstanceType<typeof Container> & { webContents: Contents; options: unknown }> =
  [];
const load = vi.fn<(url: string) => Promise<void>>();
const root = path.resolve(__dirname, '../../..');
const input: PluginWidgetMountInput = {
  pluginId: 'demo.plugin',
  widgetId: 'card',
  instanceId: 'one',
  workspaceKey: 'work',
  bounds: { x: 10, y: 20, width: 400, height: 300 },
};
function makeWindow() {
  return Object.assign(new EventEmitter(), {
    contentView: new Container(),
    webContents: new Contents(),
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    getContentSize: () => [800, 600],
  }) as unknown as BrowserWindow;
}
const runtimes: PluginWidgetRuntime[] = [];
function setup(maxViews = 8) {
  const win = makeWindow();
  const widget = {
    id: 'card',
    title: 'Hello',
    render: 'custom',
    entry: 'tray_menu.html',
    pageId: 'details',
  } as const;
  const record = {
    enabled: true,
    status: 'enabled',
    approvedPermissions: ['ui.contribute'],
    manifest: {
      id: input.pluginId,
      runtime: 'ui',
      trustLevel: 'sandboxed',
      permissions: ['ui.contribute'],
      entry: { ui: 'index.html' },
      contributes: { widgets: [{ ...widget }], pages: [{ id: 'details', title: 'Details' }] },
    },
    resolvedEntryPaths: { ui: path.join(root, 'index.html') },
  } as InstalledPluginRecord;
  const registerContext = vi.fn(),
    unregisterContext = vi.fn(),
    onVisibilityChange = vi.fn();
  const requireWidgetOwner = vi.fn(async () => {});
  const runtime = new PluginWidgetRuntime({
    preloadPath: path.join(root, 'preload-plugin.js'),
    maxViews,
    getPlugin: () => record,
    requireWidgetOwner,
    registerContext,
    unregisterContext,
    onVisibilityChange,
  });
  runtimes.push(runtime);
  return {
    runtime,
    record,
    win,
    registerContext,
    unregisterContext,
    onVisibilityChange,
    requireWidgetOwner,
  };
}
afterEach(() => {
  for (const runtime of runtimes) runtime.dispose();
  runtimes.length = 0;
  views.length = 0;
  load.mockReset();
  vi.restoreAllMocks();
});

describe('custom widget runtime', () => {
  it('registers isolated contexts before load, resolves the declared entry and keeps instances independent', async () => {
    const { runtime, win, registerContext, unregisterContext, requireWidgetOwner } = setup();
    await runtime.mount(win, input);
    await runtime.mount(win, { ...input, instanceId: 'two' });
    expect(requireWidgetOwner).toHaveBeenCalledWith('work', 'demo.plugin', 'one', 'card');
    expect(registerContext.mock.invocationCallOrder[0]).toBeLessThan(
      load.mock.invocationCallOrder[0]
    );
    const [a, b] = views;
    expect(a.options).toMatchObject({
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        webviewTag: false,
        preload: path.join(root, 'preload-plugin.js'),
      },
    });
    expect(a.options).not.toEqual(b.options);
    expect(a.webContents.session.setPermissionRequestHandler).toHaveBeenCalledOnce();
    expect(a.webContents.setWindowOpenHandler).toHaveBeenCalledOnce();
    expect(a.webContents.loadURL).toHaveBeenCalledWith(
      pathToFileURL(path.join(root, 'tray_menu.html')).href
    );
    expect(runtime.getRuntimeContext(a.webContents.id)).toMatchObject({
      pluginId: input.pluginId,
      pageId: '__widget__:card',
      instanceId: 'one',
      workspaceKey: 'work',
      widgetId: 'card',
      permissions: ['ui.contribute'],
    });
    runtime.close(win, 'one');
    runtime.close(win, 'one');
    expect(a.webContents.close).toHaveBeenCalledOnce();
    expect(unregisterContext).toHaveBeenCalledExactlyOnceWith(a.webContents.id);
    expect(runtime.getRuntimeContext(a.webContents.id)).toBeUndefined();
    expect(runtime.getRuntimeContext(b.webContents.id)?.instanceId).toBe('two');
    runtime.clearPlugin(input.pluginId);
    expect(b.webContents.close).toHaveBeenCalledOnce();
  });

  it('intersects clip and window rectangles while preserving the full widget viewport', async () => {
    const { runtime, win, onVisibilityChange } = setup();
    const clipped = {
      ...input,
      bounds: { x: -10, y: -20, width: 900, height: 400 },
      clipBounds: { x: 20, y: 40, width: 880, height: 400 },
    };
    await runtime.mount(win, clipped);
    const parent = vi.mocked(win.contentView.addChildView).mock.calls[0][0];
    expect(parent.setBounds).toHaveBeenLastCalledWith({ x: 20, y: 40, width: 780, height: 340 });
    expect(views[0].setBounds).toHaveBeenLastCalledWith({
      x: -30,
      y: -60,
      width: 900,
      height: 400,
    });
    runtime.update(win, { ...input, dragging: true });
    runtime.update(win, { ...input, overlayOpen: true });
    runtime.update(win, { ...input, visible: false });
    runtime.update(win, { ...input, bounds: { ...input.bounds, x: 900 } });
    expect(views[0].setVisible).toHaveBeenLastCalledWith(false);
    runtime.update(win, input);
    runtime.setVisible(win, 'one', false);
    runtime.setVisible(win, 'one', true);
    expect(onVisibilityChange.mock.calls.map(([, visible]) => visible)).toEqual([
      true,
      false,
      true,
      false,
      true,
    ]);
    runtime.closeAll();
    expect(onVisibilityChange.mock.calls.at(-1)?.[1]).toBe(false);
  });

  it('rejects invalid owners, preview, disabled plugins, invalid bounds and missing grants before creation', async () => {
    const { win, runtime, record, requireWidgetOwner } = setup();
    for (const patch of [
      { widgetId: 'unknown' },
      { pluginId: 'other' },
      { workspaceKey: '' },
      { preview: true },
      { bounds: { ...input.bounds, width: Infinity } },
    ]) {
      await expect(runtime.mount(win, { ...input, ...patch })).rejects.toThrow();
    }
    requireWidgetOwner.mockRejectedValueOnce(new Error('wrong owner'));
    await expect(runtime.mount(win, input)).rejects.toThrow();
    record.enabled = false;
    await expect(runtime.mount(win, input)).rejects.toThrow();
    record.enabled = true;
    record.approvedPermissions = [];
    await expect(runtime.mount(win, input)).rejects.toThrow();
    expect(views).toHaveLength(0);
  });

  it('rejects missing files, undeclared or escaping entries and real paths outside the package', async () => {
    const { runtime, win, record } = setup();
    const widget = record.manifest.contributes.widgets![0];
    for (const entry of ['../file.html', 'https://example.org/x.html', 'missing.html', undefined]) {
      widget.entry = entry;
      await expect(runtime.mount(win, input)).rejects.toThrow();
    }
    widget.entry = 'tray_menu.html';
    const realpath = fs.realpath;
    vi.spyOn(fs, 'realpath').mockImplementation(async (value) =>
      String(value).endsWith('tray_menu.html')
        ? path.resolve(root, '../other.html')
        : realpath(value)
    );
    await expect(runtime.mount(win, input)).rejects.toThrow();
    expect(views).toHaveLength(0);
  });

  it('reserves slots while authorizing and never resurrects a cancelled mount', async () => {
    const { runtime, win, requireWidgetOwner } = setup(1);
    let release!: () => void;
    requireWidgetOwner.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const mounting = runtime.mount(win, input);
    await expect(runtime.mount(win, { ...input, instanceId: 'two' })).rejects.toMatchObject({
      code: 'QUOTA_EXCEEDED',
    });
    runtime.close(win, 'one');
    release();
    await expect(mounting).rejects.toThrow();
    expect(views).toHaveLength(0);
    await runtime.mount(win, input);
    await expect(runtime.mount(makeWindow(), input)).rejects.toMatchObject({
      code: 'QUOTA_EXCEEDED',
    });
    runtime.dispose();
    await expect(runtime.mount(win, input)).rejects.toThrow();
  });

  it('removes failed loads, supports retry and cleans a crashed view or a closed window', async () => {
    const { runtime, win, unregisterContext } = setup(1);
    load.mockRejectedValueOnce(Error('failed'));
    await expect(runtime.mount(win, input)).rejects.toThrow();
    expect(views[0].webContents.close).toHaveBeenCalledOnce();
    await runtime.mount(win, input);
    views[1].webContents.emit('render-process-gone');
    expect(views[1].webContents.close).toHaveBeenCalledOnce();
    await runtime.mount(win, input);
    win.emit('closed');
    expect(views[2].webContents.close).toHaveBeenCalledOnce();
    expect(unregisterContext).toHaveBeenCalledTimes(3);
    expect(win.listenerCount('resize')).toBe(0);
  });

  it('closes an unauthorized load before attaching it and revokes the registered context', async () => {
    const { runtime, record, win, unregisterContext } = setup();
    load.mockImplementationOnce(async () => {
      record.approvedPermissions = [];
    });
    await expect(runtime.mount(win, input)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(win.contentView.addChildView).not.toHaveBeenCalled();
    expect(unregisterContext).toHaveBeenCalledExactlyOnceWith(views[0].webContents.id);
    expect(views[0].webContents.close).toHaveBeenCalledOnce();
  });

  it('rechecks the persisted instance after navigation and before showing the card', async () => {
    const { runtime, win, requireWidgetOwner } = setup();
    requireWidgetOwner.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('deleted'));
    await expect(runtime.mount(win, input)).rejects.toThrow();
    expect(win.contentView.addChildView).not.toHaveBeenCalled();
    expect(views[0].webContents.close).toHaveBeenCalledOnce();
  });

  it('scopes identical IDs to windows and rejects mismatched updates without hijacking an existing view', async () => {
    const { runtime, win, record } = setup();
    const other = makeWindow();
    await runtime.mount(win, input);
    await runtime.mount(other, input);
    expect(() => runtime.update(win, { ...input, workspaceKey: 'stale' })).toThrow(
      'OWNER_MISMATCH'
    );
    expect(() => runtime.update(win, { ...input, widgetId: 'other' })).toThrow('OWNER_MISMATCH');
    win.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    expect(views[0].webContents.close).not.toHaveBeenCalled();
    win.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(views[0].webContents.close).toHaveBeenCalledOnce();
    expect(views[1].webContents.close).not.toHaveBeenCalled();
    record.enabled = false;
    expect(runtime.getRuntimeContext(views[1].webContents.id)).toBeUndefined();
    expect(views[1].webContents.close).toHaveBeenCalledOnce();
  });

  it('recomputes visibility on resize and minimize, then removes all window listeners on host failure', async () => {
    const { runtime, win, onVisibilityChange } = setup();
    await runtime.mount(win, input);
    win.getContentSize = () => [5, 5];
    win.emit('resize');
    win.getContentSize = () => [800, 600];
    win.emit('resize');
    win.isMinimized = () => true;
    win.emit('minimize');
    win.isMinimized = () => false;
    win.emit('restore');
    win.webContents.emit('render-process-gone');
    expect(onVisibilityChange.mock.calls.map(([, visible]) => visible)).toEqual([
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(win.webContents.listenerCount('did-start-navigation')).toBe(0);
    expect(win.listenerCount('resize')).toBe(0);
    expect(win.contentView.removeChildView).toHaveBeenCalledOnce();
  });

  it('applies the latest bounds and visibility if updates arrive while loading', async () => {
    const { runtime, win } = setup();
    load.mockImplementationOnce(async () => {
      runtime.update(win, { ...input, overlayOpen: true, bounds: { ...input.bounds, x: 111 } });
    });
    await runtime.mount(win, input);
    expect(views[0].setVisible).not.toHaveBeenCalledWith(true);
    runtime.update(win, { ...input, bounds: { ...input.bounds, x: 111 } });
    expect(views[0].setVisible).toHaveBeenLastCalledWith(true);
    const parent = vi.mocked(win.contentView.addChildView).mock.calls[0][0];
    expect(parent.setBounds).toHaveBeenLastCalledWith({ ...input.bounds, x: 111 });
  });

  it('times out stalled authorization, releases the slot and allows a fresh mount', async () => {
    const { runtime, win, requireWidgetOwner } = setup(1);
    vi.useFakeTimers();
    try {
      requireWidgetOwner.mockImplementationOnce(() => new Promise<void>(() => {}));
      const pending = expect(runtime.mount(win, input)).rejects.toThrow(
        'PLUGIN_WIDGET_LOAD_TIMEOUT'
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await pending;
      expect(vi.getTimerCount()).toBe(0);
      expect(win.listenerCount('resize')).toBe(0);
      expect(views).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
    await runtime.mount(win, input);
    expect(views).toHaveLength(1);
  });
});
