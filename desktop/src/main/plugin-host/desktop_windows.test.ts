import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';
import type { DesktopWebAppearance } from '@/contracts/desktop_widgets';
import type { WebContents } from 'electron';
import { DesktopWindows, freeDesktopBounds, loadDesktopPins } from './desktop_windows';
import { RemoteWidgetSessions } from './remote_widget_sessions';
import { PluginQuotaService } from './quota';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import sample from '../../../../examples/desktop-focus/guyantools.plugin.json';
import { validatePluginManifest } from './manifest_resolver';
import { PluginContributionAssembler } from './contribution_assembler';

const open: FakeWindow[] = [];
const display = { id: 34, workArea: { x: -2500, y: -180, width: 1250, height: 730 } };
const screenEvents = new EventEmitter();
let screens = [display];
const fakeScreen = Object.assign(screenEvents, {
  getDisplayMatching: () => screens[0],
  getPrimaryDisplay: () => screens[0],
  getAllDisplays: () => screens,
});
let serial = 70;
class FakeWindow extends EventEmitter {
  destroyed = false;
  webContents = Object.assign(new EventEmitter(), {
    id: serial++,
    send: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    isDestroyed: () => this.destroyed,
  }) as unknown as WebContents;
  constructor(readonly options: { x: number; y: number; width: number; height: number }) {
    super();
    open.push(this);
  }
  isDestroyed() {
    return this.destroyed;
  }
  isVisible() {
    return !this.destroyed;
  }
  setMinimumSize = vi.fn();
  setMaximumSize = vi.fn();
  setBackgroundMaterial = vi.fn();
  setBounds = vi.fn((rect: ReturnType<FakeWindow['getBounds']>) => {
    Object.assign(this.options, rect);
    this.emit('moved');
    this.emit('resized');
  });
  getNativeWindowHandle() {
    return Buffer.from([5, 0, 0, 0, 0, 0, 0, 0]);
  }
  getBounds() {
    return {
      x: this.options.x,
      y: this.options.y,
      width: this.options.width,
      height: this.options.height,
    };
  }
  loadFile = vi.fn().mockResolvedValue(undefined);
  showInactive = vi.fn();
  setIgnoreMouseEvents = vi.fn();
  destroy() {
    this.destroyed = true;
    this.emit('closed');
  }
}
vi.mock('electron', () => ({
  get BrowserWindow() {
    return FakeWindow;
  },
  get screen() {
    return fakeScreen;
  },
  app: { getPath: () => '/test' },
}));
const add = { op: 'add' as const, pluginId: sample.id, widgetId: 'focus' };
function setup(activationGate?: Promise<void>) {
  const manifest: unknown = structuredClone(sample);
  validatePluginManifest(manifest);
  const record: InstalledPluginRecord = {
    manifest,
    enabled: true,
    status: 'enabled',
    approvedPermissions: manifest.permissions,
    installSource: { type: 'local' },
    resolvedEntryPaths: {},
    installedAt: '2026',
    updatedAt: '2026',
  };
  const catalog = new PluginContributionAssembler();
  const worker = { id: -2, isDestroyed: () => false, send: vi.fn() };
  const release = vi.fn();
  const acquire = vi.fn(async () => {
    await activationGate;
    return release;
  });
  const state = {
    pins: [] as unknown[],
    workspace: 'a',
    appearance: { theme: 'light', surfaceMode: 'normal' } as DesktopWebAppearance,
  };
  const invoke = vi.fn().mockResolvedValue({ attached: true, showing: true });
  const engine = { invoke } as unknown as NativeRuntimeHandle;
  const changed = vi.fn(),
    instanceChanged = vi.fn(),
    execute = vi.fn().mockResolvedValue({ value: 7, progress: 140, unknown: true });
  const windows: DesktopWindows = new DesktopWindows({
    owner: (p, id) => {
      const row = catalog
        .listDesktopWidgets([record])
        .find((r) => r.pluginId === p && r.contribution.id === id);
      return row && { installedAt: record.installedAt, widget: row.contribution };
    },
    workspace: () => state.workspace,
    engine: () => engine,
    appearance: () => state.appearance,
    read: () => state.pins,
    save: async (pins) => {
      state.pins = pins;
    },
    changed,
    instanceChanged,
    closeHost: (id) => sessions.clearRuntime(id),
    execute,
  });
  const requireWidgetOwner = vi.fn(async () => {
    throw Error('unexpected home authorization');
  });
  const sessions: RemoteWidgetSessions = new RemoteWidgetSessions({
    host: () => undefined,
    desktopOwner: (h, i) => windows.owns(h, i),
    worker: () => worker,
    record: () => record,
    workspaceKey: () => state.workspace,
    workspace: { requireWidgetOwner, requireActive: async () => {} },
    activation: { acquire },
    appearance: () => ({ theme: 'light', surfaceMode: 'normal', locale: 'zh' }),
    quota: new PluginQuotaService(),
    audit: { record: vi.fn() },
  });
  return {
    windows,
    sessions,
    worker,
    record,
    state,
    requireWidgetOwner,
    release,
    acquire,
    invoke,
    execute,
    instanceChanged,
  };
}
beforeEach(() => {
  open.length = 0;
  screens = [display];
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', false);
  vi.stubGlobal('MAIN_WINDOW_VITE_NAME', 'main_window');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe('desktop contributions', () => {
  it('exposes only owned Web instances in work-area coordinates and respects live grants', async () => {
    const { windows, instanceChanged, state } = setup();
    try {
      const [pin] = await windows.manage(add);
      const { pluginId, instanceId } = pin;
      expect(windows.instances('foreign')).toEqual([]);
      expect(windows.instances(pluginId)[0]).toMatchObject({
        instanceId,
        active: true,
        render: 'remote',
        bounds: { x: pin.x - display.workArea.x, y: pin.y - display.workArea.y },
      });
      expect(() => windows.refreshInstance('foreign', instanceId)).toThrow();
      windows.refreshInstance(pluginId, instanceId);
      windows.refreshInstance(pluginId, instanceId);
      expect(open[0].webContents.send).toHaveBeenCalledWith('desktop:widget-refresh');
      expect(open[0].webContents.send).toHaveBeenCalledOnce();
      const write = (patch: Parameters<DesktopWindows['updateInstance']>[2], permit = true) =>
        windows.updateInstance(pluginId, instanceId, patch, () => permit);
      await expect(write({ visible: false }, false)).rejects.toThrow();
      await expect(write({ locked: true })).rejects.toThrow();
      await expect(write({ bounds: { x: 20, y: 30 } })).resolves.toMatchObject({
        bounds: { x: 20, y: 30 },
      });
      expect(open[0].getBounds()).toMatchObject({ x: -2480, y: -150 });
      await expect(write({ visible: false })).resolves.toMatchObject({ active: false });
      expect(open[0].destroyed).toBe(true);
      await expect(write({ visible: true, clickThrough: true })).resolves.toMatchObject({
        active: true,
        clickThrough: true,
      });
      expect(instanceChanged).toHaveBeenCalledWith(pluginId, {
        widgetId: 'focus',
        instanceId,
        kind: 'updated',
      });
      const queued = write({ visible: false });
      state.workspace = 'another';
      await expect(queued).rejects.toThrow();
      expect(windows.instances(pluginId)).toEqual([]);
    } finally {
      windows.dispose();
    }
  });

  it('projects saved positions when the work area changes, without rewriting temporary bounds', async () => {
    vi.useFakeTimers();
    const f = setup();
    await f.windows.manage(add);
    const original = open[0].getBounds();
    const saved = JSON.stringify(f.state.pins);
    expect(fakeScreen.listenerCount('display-metrics-changed')).toBe(1);
    screens = [{ ...display, workArea: { x: -960, y: -480, width: 720, height: 465 } }];
    for (let n = 0; n < 8; n++) fakeScreen.emit('display-metrics-changed');
    await vi.advanceTimersByTimeAsync(500);
    const rect = open[0].getBounds();
    expect(rect.x).toBe(
      -960 + Math.round(((original.x + 2500) * (720 - original.width)) / (1250 - original.width))
    );
    expect(rect.y).toBe(
      -480 + Math.round(((original.y + 180) * (465 - original.height)) / (730 - original.height))
    );
    expect(open[0].setBounds).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.state.pins)).toBe(saved);
    screens = [{ id: 44, workArea: { x: 8, y: 18, width: 180, height: 105 } }];
    fakeScreen.emit('display-removed');
    await vi.advanceTimersByTimeAsync(550);
    expect(open[0].getBounds()).toEqual(screens[0].workArea);
    expect(open[0].setMaximumSize).toHaveBeenLastCalledWith(180, 105);
    expect(JSON.stringify(f.state.pins)).toBe(saved);
    screens = [screens[0], display];
    fakeScreen.emit('display-added');
    await vi.advanceTimersByTimeAsync(500);
    expect(open[0].getBounds()).toEqual(original);
    expect(open).toHaveLength(1);
    expect(JSON.stringify(f.state.pins)).toBe(saved);
    fakeScreen.emit('display-metrics-changed');
    f.windows.setShowing(false);
    for (const event of ['display-metrics-changed', 'display-added', 'display-removed'])
      expect(fakeScreen.listenerCount(event)).toBe(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(open[0].setBounds).toHaveBeenCalledTimes(3);
    f.windows.dispose();
    f.sessions.dispose();
  });

  it('reflows adjacent Web widgets when projection shrinks their gap', async () => {
    vi.useFakeTimers();
    const f = setup();
    await f.windows.manage(add);
    await f.windows.manage({ ...add, widgetId: 'summary' });
    const saved = JSON.stringify(f.state.pins);
    screens = [{ id: display.id, workArea: { x: 5, y: 15, width: 560, height: 482 } }];
    fakeScreen.emit('display-metrics-changed');
    await vi.advanceTimersByTimeAsync(600);
    const [a, b] = open.map((w) => w.getBounds());
    expect(a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
    expect(JSON.stringify(f.state.pins)).toBe(saved);
    f.windows.dispose();
    f.sessions.dispose();
  });

  it('restores a hidden pin into a smaller screen and preserves the new manual placement', async () => {
    vi.useFakeTimers();
    const f = setup();
    const [pin] = await f.windows.manage(add);
    f.windows.setShowing(false);
    screens = [{ id: 34, workArea: { x: 20, y: 10, width: 700, height: 400 } }];
    f.windows.setShowing(true);
    await f.windows.manage({ op: 'list' });
    const current = open[1];
    expect(current.getBounds().x).toBeGreaterThan(20);
    expect(current.getBounds().x + pin.width).toBeLessThanOrEqual(720);
    current.setBounds({ ...current.getBounds(), x: 20, y: 10 });
    await vi.advanceTimersByTimeAsync(400);
    expect(f.state.pins[0]).toMatchObject({ x: 20, y: 10, display: screens[0] });
    screens = [display];
    fakeScreen.emit('display-metrics-changed');
    await vi.advanceTimersByTimeAsync(500);
    expect(current.getBounds()).toMatchObject({ x: display.workArea.x, y: display.workArea.y });
    f.windows.dispose();
    f.sessions.dispose();
  });
  it('avoids existing cards on negative-coordinate displays and fits small work areas', () => {
    const area = display.workArea;
    const size = { width: 320, height: 175 };
    const first = freeDesktopBounds(area, size, []);
    const second = freeDesktopBounds(area, size, [first]);
    expect(second.y).toBeGreaterThan(first.y + first.height);
    expect(second.x).toBe(first.x);
    expect(first.x + first.width).toBeLessThan(area.x + area.width);
    const compact = { x: -700, y: 20, width: 130, height: 85 };
    expect(freeDesktopBounds(compact, size, [first])).toEqual(compact);
  });
  it('updates the live desktop surface independently of theme and keeps its web instance', async () => {
    const f = setup();
    try {
      const [pin] = await f.windows.manage(add);
      const win = open[0];
      const host = win.webContents;
      expect(f.windows.context(host)).toMatchObject({
        ...f.state.appearance,
        instanceId: pin.instanceId,
      });
      f.state.appearance.surfaceMode = 'acrylic';
      f.windows.theme();
      expect(host.send).toHaveBeenCalledWith('desktop:theme', {
        theme: 'light',
        surfaceMode: 'acrylic',
      });
      if (process.platform === 'win32')
        expect(win.setBackgroundMaterial).toHaveBeenLastCalledWith('acrylic');
      f.state.appearance.theme = 'dark';
      f.windows.theme();
      f.windows.theme();
      expect(
        vi.mocked(host.send).mock.calls.filter(([key]) => key === 'desktop:theme')
      ).toHaveLength(2);
      f.state.appearance.surfaceMode = 'liquid-glass';
      f.windows.theme();
      expect(host.send).toHaveBeenCalledWith('desktop:theme', {
        theme: 'dark',
        surfaceMode: 'liquid-glass',
      });
      if (process.platform === 'win32')
        expect(win.setBackgroundMaterial).toHaveBeenLastCalledWith('acrylic');
      win.setBackgroundMaterial.mockImplementation(() => {
        throw Error('no system material');
      });
      f.state.appearance.surfaceMode = 'normal';
      f.windows.theme();
      expect(host.send).toHaveBeenCalledWith('desktop:theme', {
        theme: 'dark',
        surfaceMode: 'normal',
      });
      expect(f.windows.context(host)).toMatchObject({
        ...f.state.appearance,
        instanceId: pin.instanceId,
      });
      expect(open).toHaveLength(1);
    } finally {
      f.windows.dispose();
      f.sessions.dispose();
    }
  });
  it('binds visible frames to the registered window and workspace without granting home access', async () => {
    const f = setup();
    const [pin] = await f.windows.manage(add);
    await f.windows.manage(add);
    expect(open).toHaveLength(1);
    expect(open[0].options).toMatchObject({
      skipTaskbar: true,
      frame: false,
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        webviewTag: false,
      },
    });
    expect(f.invoke).toHaveBeenCalledWith('runtime.command.invoke', {
      commandId: 'desktop.web.v1',
      awaitResult: true,
      payload: { hwnd: 5 },
    });
    const host = open[0].webContents;
    const input = {
      pluginId: pin.pluginId,
      widgetId: pin.widgetId,
      instanceId: pin.instanceId,
      width: 350,
      height: 148,
      colSpan: 4,
      rowSpan: 2,
    };
    await expect(f.sessions.mount(host, input)).rejects.toThrow();
    await expect(
      f.sessions.mountDesktop(host, { ...input, instanceId: 'guest' })
    ).rejects.toThrow();
    await expect(
      f.sessions.mountDesktop(host, { ...input, widgetId: 'summary' })
    ).rejects.toThrow();
    await expect(f.windows.command(host, 'action')).rejects.toThrow();
    const sessionId = await f.sessions.mountDesktop(host, input);
    f.sessions.closeAll('window');
    expect(f.sessions.count(sample.id)).toBe(1);
    expect(f.requireWidgetOwner).not.toHaveBeenCalled();
    await f.sessions.frame(f.worker, {
      type: 'snapshot',
      sessionId,
      revision: 1,
      root: { id: 1, tag: 'button', text: 'test', events: { click: 1 } },
    });
    expect(host.send).toHaveBeenCalledWith(
      'plugin-host:remote-ui:frame',
      expect.objectContaining({ type: 'snapshot' })
    );
    f.state.workspace = 'b';
    f.windows.revalidate();
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.sessions.count(sample.id)).toBe(0);
    expect(open[0].destroyed).toBe(true);
    expect(f.windows.list()).toEqual([]);
    f.windows.dispose();
    f.sessions.dispose();
  });
  it('dispatches only declared widget commands, clamps returned content and closes on permission changes', async () => {
    const f = setup();
    await f.windows.manage({ ...add, widgetId: 'summary' });
    const host = open[0].webContents;
    expect(() => f.windows.context({ id: host.id } as WebContents)).toThrow();
    await expect(f.windows.command(host, 'action')).resolves.toMatchObject({
      value: '7',
      progress: 100,
    });
    expect(f.execute).toHaveBeenCalledWith(
      expect.objectContaining({ widgetId: 'summary' }),
      sample.id + '.finish',
      'action',
      expect.any(Object)
    );
    f.record.approvedPermissions = ['ui.contribute'];
    f.windows.revalidate();
    expect(open[0].destroyed).toBe(true);
    expect(f.windows.list()).toEqual([]);
    await expect(f.windows.command(host, 'load')).rejects.toThrow();
    f.windows.dispose();
    f.sessions.dispose();
  });
  it('retains a pin hidden while its HWND is being attached and ignores the late response', async () => {
    const f = setup();
    let anchored!: () => void;
    f.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          anchored = () => resolve({ attached: true, showing: true });
        })
    );
    const pending = f.windows.manage(add);
    await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledOnce());
    f.windows.setShowing(false);
    expect(open[0].destroyed).toBe(true);
    anchored();
    expect(await pending).toHaveLength(1);
    expect(open[0].showInactive).not.toHaveBeenCalled();
    f.windows.setShowing(true);
    await f.windows.manage({ op: 'list' });
    expect(open[1].showInactive).toHaveBeenCalledOnce();
    f.windows.dispose();
    f.sessions.dispose();
  });

  it('releases a pending worker acquisition when its desktop pin is removed', async () => {
    let unlock!: () => void;
    const gate = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const f = setup(gate);
    const [pin] = await f.windows.manage(add);
    const owner = open[0].webContents;
    const mount = f.sessions.mountDesktop(owner, {
      pluginId: pin.pluginId,
      widgetId: pin.widgetId,
      instanceId: pin.instanceId,
      width: 330,
      height: 155,
      colSpan: 4,
      rowSpan: 2,
    });
    await vi.waitFor(() => expect(f.acquire).toHaveBeenCalledOnce());
    await f.windows.remove(owner);
    expect(f.sessions.count(sample.id)).toBe(0);
    unlock();
    await expect(mount).rejects.toThrow();
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.worker.send).not.toHaveBeenCalled();
    expect(f.windows.list()).toEqual([]);
    f.windows.dispose();
    f.sessions.dispose();
  });

  it('cannot remove a pin in the new workspace with a queued click from the previous one', async () => {
    const f = setup();
    await f.windows.manage(add);
    const previous = open[0].webContents;
    const other = {
      ...(f.state.pins[0] as object),
      workspace: 'b',
      instanceId: 'desktop-4639afda-3cdd-405e-a6b5-0b1ec441ebaa',
    };
    f.state.pins.push(other);
    const stale = f.windows.remove(previous);
    f.state.workspace = 'b';
    f.windows.closeAll();
    await expect(stale).rejects.toThrow('DESKTOP_WIDGET_UNAVAILABLE');
    expect(f.windows.list()[0].instanceId).toBe(other.instanceId);
    expect(f.state.pins).toHaveLength(2);
    f.windows.dispose();
    f.sessions.dispose();
  });

  it('rolls back failed anchors, restores hidden pins, persists released bounds and removes them on request', async () => {
    const f = setup();
    f.invoke.mockResolvedValueOnce({ attached: false });
    await expect(f.windows.manage(add)).rejects.toThrow('挂载失败');
    expect(f.windows.list()).toEqual([]);
    await f.windows.manage(add);
    f.windows.setShowing(false);
    expect(open[1].destroyed).toBe(true);
    expect(f.windows.list()).toHaveLength(1);
    f.windows.setShowing(true);
    await f.windows.manage({ op: 'list' });
    expect(open).toHaveLength(3);
    vi.useFakeTimers();
    open[2].options.x = -2010;
    open[2].emit('moved');
    open[2].emit('resized');
    await vi.advanceTimersByTimeAsync(370);
    expect(f.windows.list()[0].x).toBe(-2010);
    const data = f.windows.list()[0];
    const valid = { ...data, workspace: 'a', installedAt: '2026' };
    expect(loadDesktopPins([null, valid, valid, { ...valid, width: Infinity }])).toEqual([valid]);
    await f.windows.remove(open[2].webContents);
    expect(f.windows.list()).toEqual([]);
    expect(open[2].destroyed).toBe(true);
    f.windows.dispose();
    f.sessions.dispose();
  });
});
