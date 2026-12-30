import { BrowserWindow, screen, type WebContents, type Rectangle } from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  PluginDesktopWidgetContribution as Widget,
  PluginDesktopChange,
  PluginDesktopInstance,
  PluginDesktopPatch,
  PluginWidgetView,
  RemoteMountInput,
} from '@guyantools/plugin-sdk';
import type {
  DesktopPin,
  DesktopPinAction,
  DesktopWebAppearance,
  DesktopWebContext,
} from '@/contracts/desktop_widgets';
import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';
import { waitForDevServer } from '../windows/wait_for_dev_server';

interface Stored extends DesktopPin {
  visible?: boolean;
  clickThrough?: boolean;
  workspace: string;
  installedAt: string;
  display?: { id: number; workArea: Rectangle };
}
type Host = Pick<WebContents, 'id' | 'send' | 'isDestroyed'>;
interface Entry {
  win: BrowserWindow;
  host: WebContents;
  pin: Stored;
  bounds: Rectangle;
  widget: Widget;
  ready: boolean;
  cancelled?: boolean;
  writing?: NodeJS.Timeout;
  busy: boolean;
  lastRefresh?: number;
  appearance?: DesktopWebAppearance;
}
interface Provider {
  widget: Widget;
  installedAt: string;
}
interface Options {
  owner(pluginId: string, widgetId: string): Provider | undefined;
  engine(): NativeRuntimeHandle | undefined;
  workspace(): string;
  appearance(): DesktopWebAppearance;
  nativeBounds?(): Promise<Rectangle[]>;
  read(): unknown;
  save(records: Stored[]): Promise<void>;
  changed(): void;
  instanceChanged?(pluginId: string, change: PluginDesktopChange): void;
  closeHost(hostId: number): void;
  execute(
    pin: DesktopPin,
    command: string,
    trigger: 'load' | 'action',
    size: { colSpan: number; rowSpan: number }
  ): Promise<unknown>;
}

export function loadDesktopPins(input: unknown): Stored[] {
  if (!Array.isArray(input)) return [];
  const result: Stored[] = [];
  const instances = new Set<string>();
  for (const row of input.slice(0, 256)) {
    if (!row || typeof row !== 'object') continue;
    const { workspace, installedAt, pluginId, widgetId, instanceId, x, y, width, height } = row;
    if (
      ![workspace, installedAt, pluginId, widgetId, instanceId].every(
        (k) => typeof k === 'string' && k.length > 0 && k.length <= 256
      ) ||
      !/^desktop-[a-f0-9-]{36}$/.test(instanceId) ||
      instances.has(instanceId) ||
      ![x, y, width, height].every((v) => Number.isSafeInteger(v) && Math.abs(v) < 1_000_000) ||
      width < 1 ||
      height < 1 ||
      result.some(
        (p) => p.workspace === workspace && p.pluginId === pluginId && p.widgetId === widgetId
      )
    )
      continue;
    instances.add(instanceId);
    const pin: Stored = {
      ...(row.visible === false ? { visible: false } : {}),
      ...(typeof row.clickThrough === 'boolean' ? { clickThrough: row.clickThrough } : {}),
      workspace,
      installedAt,
      pluginId,
      widgetId,
      instanceId,
      x,
      y,
      width,
      height,
    };
    const area = row.display?.workArea;
    if (
      Number.isSafeInteger(row.display?.id) &&
      area &&
      [area.x, area.y, area.width, area.height].every(
        (v) => Number.isSafeInteger(v) && Math.abs(v) < 1_000_000
      ) &&
      area.width > 0 &&
      area.height > 0
    ) {
      pin.display = {
        id: row.display.id,
        workArea: { x: area.x, y: area.y, width: area.width, height: area.height },
      };
    }
    result.push(pin);
  }
  return result;
}

function cleanView(value: unknown): PluginWidgetView | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const view = value as PluginWidgetView;
  const text = (v: unknown) =>
    typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 512) : undefined;
  return {
    value: text(view.value),
    message: text(view.message),
    progress:
      typeof view.progress === 'number' && Number.isFinite(view.progress)
        ? Math.max(0, Math.min(100, view.progress))
        : undefined,
    rows: Array.isArray(view.rows)
      ? view.rows
          .slice(0, 16)
          .map((r) => ({ label: text(r?.label) ?? '', value: text(r?.value) ?? '' }))
      : undefined,
  };
}

const denied = () => new Error('DESKTOP_WIDGET_UNAVAILABLE');
function dimensions(size?: Widget['size']) {
  return {
    width: Math.max(200, (size?.colSpan ?? 4) * 84),
    height: Math.max(118, (size?.rowSpan ?? 2) * 78 + 38),
  };
}

/** Screen coordinates are DIPs here. Leave room to grab a card's header. */
export function freeDesktopBounds(
  work: Rectangle,
  size: Pick<Rectangle, 'width' | 'height'>,
  occupied: Rectangle[]
) {
  const gap = 14;
  const width = Math.min(size.width, work.width),
    height = Math.min(size.height, work.height);
  const right = work.x + work.width - width;
  const bottom = work.y + work.height - height;
  let best = { x: right, y: work.y, width, height };
  let score = Infinity;
  const xs = [right - gap, ...occupied.map((o) => o.x - gap - width), work.x + gap];
  const ys = [work.y + gap, ...occupied.map((o) => o.y + o.height + gap), bottom - gap];
  for (const x of xs.sort((a, b) => b - a)) {
    for (const y of ys.sort((a, b) => a - b)) {
      const left = Math.min(right, Math.max(work.x, x)),
        top = Math.min(bottom, Math.max(work.y, y));
      const cost = occupied.reduce((total, r) => {
        const overlapX = Math.min(left + width, r.x + r.width + gap) - Math.max(left, r.x - gap);
        const overlapY = Math.min(top + height, r.y + r.height + gap) - Math.max(top, r.y - gap);
        return total + Math.max(0, overlapX) * Math.max(0, overlapY);
      }, 0);
      if (cost < score) {
        score = cost;
        best = { x: left, y: top, width, height };
      }
      if (cost === 0) return best;
    }
  }
  return best;
}

function remember(display: Pick<Electron.Display, 'id' | 'workArea'>) {
  return { id: display.id, workArea: { ...display.workArea } };
}

function sameBounds(a: Rectangle, b: Rectangle) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// All window positions are DIPs. Scale offsets within the remaining travel
// range, so a card at the right or bottom edge stays attached to that edge.
function fitPin(pin: Stored, widget: Widget) {
  const display = pin.display
    ? (screen.getAllDisplays().find((d) => d.id === pin.display!.id) ?? screen.getPrimaryDisplay())
    : screen.getDisplayMatching(pin);
  // Older pins have only global coordinates. Keep those until the next manual move.
  pin.display ??= remember(display);
  const from = pin.display.workArea;
  const work = display.workArea;
  const min = dimensions(widget.minSize ?? { colSpan: 1, rowSpan: 1 });
  const max = dimensions(widget.maxSize ?? { colSpan: 12, rowSpan: 12 });
  const width = Math.min(work.width, max.width, Math.max(min.width, pin.width));
  const height = Math.min(work.height, max.height, Math.max(min.height, pin.height));
  const project = (offset: number, oldSpace: number, space: number) =>
    Math.min(space, Math.max(0, oldSpace > 0 ? Math.round((offset * space) / oldSpace) : offset));
  return {
    bounds: {
      x: work.x + project(pin.x - from.x, from.width - pin.width, work.width - width),
      y: work.y + project(pin.y - from.y, from.height - pin.height, work.height - height),
      width,
      height,
    },
    work,
    minWidth: Math.min(work.width, min.width),
    minHeight: Math.min(work.height, min.height),
    maxWidth: Math.min(work.width, max.width),
    maxHeight: Math.min(work.height, max.height),
  };
}

function arrangePins(entries: Entry[]) {
  const layout = entries.map((entry) => ({ entry, fit: fitPin(entry.pin, entry.widget) }));
  const overlaps = (a: Rectangle, b: Rectangle) =>
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  for (const work of new Map(
    layout.map(({ fit }) => [JSON.stringify(fit.work), fit.work])
  ).values()) {
    const group = layout.filter(({ fit }) => sameBounds(fit.work, work));
    if (!group.some(({ entry }) => !sameBounds(entry.pin.display!.workArea, work))) continue;
    const occupied: Rectangle[] = [];
    const proposed = group.map(({ fit }) => {
      const rect = occupied.some((other) => overlaps(fit.bounds, other))
        ? freeDesktopBounds(work, fit.bounds, occupied)
        : fit.bounds;
      occupied.push(rect);
      return rect;
    });
    // A centered first card can block both vertical gaps. Pack from the edge
    // only if the complete group fits there without changing requested sizes.
    if (proposed.some((a, i) => proposed.some((b, j) => i < j && overlaps(a, b)))) {
      const fromEdge: Rectangle[] = [];
      for (const { fit } of group) fromEdge.push(freeDesktopBounds(work, fit.bounds, fromEdge));
      if (fromEdge.every((a, i) => fromEdge.every((b, j) => i >= j || !overlaps(a, b)))) {
        for (const [i, rect] of fromEdge.entries()) proposed[i] = rect;
      }
    }
    group.forEach(({ fit }, i) => {
      fit.bounds = proposed[i];
    });
  }
  return layout;
}

export class DesktopWindows {
  private entries = new Map<string, Entry>();
  private showing = true;
  private closing = false;
  private reflowTimer?: NodeJS.Timeout;
  private readonly displaysChanged = () => {
    clearTimeout(this.reflowTimer);
    for (const entry of this.entries.values()) clearTimeout(entry.writing);
    this.reflowTimer = setTimeout(() => {
      this.reflowTimer = undefined;
      const visible = [...this.entries.values()].filter((entry) => this.live(entry));
      for (const { entry, fit } of arrangePins(visible)) {
        const { win, pin } = entry;
        const { bounds } = fit;
        if (fit.work.width < 1 || fit.work.height < 1) continue;
        const changed = !sameBounds(entry.bounds, bounds);
        entry.bounds = bounds;
        clearTimeout(entry.writing);
        // Lower the old minimum before fitting a very small screen. Re-enable
        // the declared limits on expansion, without saving temporary geometry.
        win.setMinimumSize(1, 1);
        win.setMaximumSize(fit.maxWidth, fit.maxHeight);
        win.setMinimumSize(fit.minWidth, fit.minHeight);
        if (!sameBounds(win.getBounds(), bounds)) win.setBounds(bounds, false);
        entry.bounds = win.getBounds();
        if (entry.ready && changed) this.signal(pin, 'updated');
        if (entry.ready) void this.anchor(entry).catch(() => this.close(pin.instanceId, entry));
      }
    }, 100);
  };

  private watchDisplays(watch: boolean) {
    if (watch) {
      screen.on('display-added', this.displaysChanged);
      screen.on('display-removed', this.displaysChanged);
      screen.on('display-metrics-changed', this.displaysChanged);
    } else {
      clearTimeout(this.reflowTimer);
      this.reflowTimer = undefined;
      screen.removeListener('display-added', this.displaysChanged);
      screen.removeListener('display-removed', this.displaysChanged);
      screen.removeListener('display-metrics-changed', this.displaysChanged);
    }
  }
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly options: Options) {}

  private records() {
    return loadDesktopPins(this.options.read());
  }
  private current(pin: Stored) {
    const item = this.options.owner(pin.pluginId, pin.widgetId);
    if (
      !item ||
      item.installedAt !== pin.installedAt ||
      pin.workspace !== this.options.workspace() ||
      item.widget.render === 'native' ||
      item.widget.render === 'card'
    )
      return;
    return pin.clickThrough === undefined
      ? item.widget
      : { ...item.widget, clickThrough: pin.clickThrough };
  }
  private live(entry: Entry) {
    const widget = this.current(entry.pin);
    return (
      !this.closing &&
      !!this.options.engine() &&
      !!widget &&
      this.entries.get(entry.pin.instanceId) === entry &&
      !entry.win.isDestroyed() &&
      !entry.host.isDestroyed() &&
      (widget === entry.widget || JSON.stringify(widget) === JSON.stringify(entry.widget))
    );
  }
  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const operation = this.tail.then(fn, fn);
    this.tail = operation.catch(() => {});
    return operation;
  }
  list(): DesktopPin[] {
    return this.records()
      .filter((p) => !!this.current(p))
      .map(({ pluginId, widgetId, instanceId, x, y, width, height }) => ({
        pluginId,
        widgetId,
        instanceId,
        ...(this.entries.get(instanceId)?.bounds ?? { x, y, width, height }),
      }));
  }
  private signal(pin: Stored, kind: PluginDesktopChange['kind']) {
    this.options.instanceChanged?.(pin.pluginId, {
      widgetId: pin.widgetId,
      instanceId: pin.instanceId,
      kind,
    });
  }
  instances(pluginId: string): PluginDesktopInstance[] {
    return this.records().flatMap((pin): PluginDesktopInstance[] => {
      if (pin.pluginId !== pluginId) return [];
      const widget = this.current(pin);
      if (!widget || (widget.render !== 'remote' && widget.render !== 'declarative')) return [];
      const entry = this.entries.get(pin.instanceId);
      const bounds = entry?.bounds ?? fitPin(pin, widget).bounds;
      const { workArea } = screen.getDisplayMatching(bounds);
      return [
        {
          widgetId: pin.widgetId,
          instanceId: pin.instanceId,
          render: widget.render,
          title: widget.title,
          visible: pin.visible !== false,
          active: !!entry?.ready && this.live(entry),
          folded: false,
          locked: false,
          clickThrough: !!widget.clickThrough,
          bounds: {
            width: bounds.width,
            height: bounds.height,
            x: bounds.x - workArea.x,
            y: bounds.y - workArea.y,
          },
        },
      ];
    });
  }
  refreshInstance(pluginId: string, instanceId: string) {
    const entry = this.entries.get(instanceId);
    if (
      !entry ||
      !this.live(entry) ||
      !entry.ready ||
      entry.pin.pluginId !== pluginId ||
      (entry.widget.render !== 'remote' && !entry.widget.dataCommandId)
    )
      throw denied();
    const now = Date.now();
    if (entry.lastRefresh !== undefined && now - entry.lastRefresh < 100) return;
    entry.lastRefresh = now;
    entry.host.send('desktop:widget-refresh');
  }
  updateInstance(
    pluginId: string,
    instanceId: string,
    patch: PluginDesktopPatch,
    authorized: () => boolean
  ) {
    const workspace = this.options.workspace();
    return this.enqueue(async () => {
      const records = this.records();
      const pin = records.find(
        (p) => p.pluginId === pluginId && p.instanceId === instanceId && p.workspace === workspace
      );
      if (
        !pin ||
        this.closing ||
        !authorized() ||
        Object.keys(patch).some((k) => !['bounds', 'visible', 'clickThrough'].includes(k))
      )
        throw denied();
      const widget = this.current(pin);
      if (!widget) throw denied();
      const entry = this.entries.get(instanceId);
      if (patch.bounds) {
        const old = entry?.bounds ?? fitPin(pin, widget).bounds;
        const display = screen.getDisplayMatching(old);
        const { x, y, ...size } = patch.bounds;
        Object.assign(pin, old, size, {
          x: x === undefined ? old.x : x + display.workArea.x,
          y: y === undefined ? old.y : y + display.workArea.y,
          display: remember(display),
        });
        Object.assign(pin, fitPin(pin, widget).bounds);
      }
      if (patch.visible !== undefined) pin.visible = patch.visible;
      if (patch.clickThrough !== undefined) pin.clickThrough = patch.clickThrough;
      await this.options.save(records);
      if (!authorized() || this.closing || !this.current(pin)) throw denied();
      if (pin.visible === false || widget.clickThrough !== this.current(pin)?.clickThrough)
        this.close(instanceId, entry, true);
      if (this.showing && pin.visible !== false) {
        if (entry && this.live(entry)) {
          if (patch.bounds) {
            clearTimeout(entry.writing);
            const bounds = fitPin(pin, widget).bounds;
            Object.assign(entry.pin, pin);
            entry.bounds = bounds;
            entry.win.setBounds(bounds, false);
            entry.bounds = entry.win.getBounds();
          }
        } else await this.open(pin);
      }
      if (!authorized() || !this.current(pin)) throw denied();
      this.signal(pin, 'updated');
      this.options.changed();
      return this.instances(pluginId).find((i) => i.instanceId === instanceId)!;
    });
  }
  manage(action: DesktopPinAction, source?: WebContents, authorized?: () => boolean) {
    // A queued click must never act on a different workspace or a replacement window.
    const workspace = this.options.workspace();
    return this.enqueue(async () => {
      if (
        !action ||
        this.closing ||
        (authorized && !authorized()) ||
        !['add', 'remove', 'list'].includes(action.op)
      )
        throw denied();
      if (action.op === 'list') return this.list();
      const { pluginId, widgetId } = action;
      if (
        typeof pluginId !== 'string' ||
        typeof widgetId !== 'string' ||
        !workspace ||
        workspace !== this.options.workspace()
      )
        throw denied();
      const records = this.records();
      const found = records.find(
        (p) => p.workspace === workspace && p.pluginId === pluginId && p.widgetId === widgetId
      );
      if (action.op === 'remove') {
        if (source && this.require(source).pin.instanceId !== found?.instanceId) throw denied();
        if (found) {
          await this.options.save(records.filter((r) => r !== found));
          this.close(found.instanceId);
          // After the save, an authorization callback that requires a live pin
          // will intentionally return false. Recheck the installation directly.
          if (this.current(found)) this.signal(found, 'removed');
        }
      } else {
        const owner = this.options.owner(pluginId, widgetId);
        if (
          !owner ||
          owner.widget.render === 'native' ||
          owner.widget.render === 'card' ||
          !this.options.engine()
        )
          throw denied();
        const active = records.filter((p) => !!this.current(p));
        if ((!found || !this.current(found)) && active.length >= 12)
          throw new Error('最多可同时固定 12 个 Web 组件');
        const primary = screen.getPrimaryDisplay();
        const work = primary.workArea;
        const size = dimensions(owner.widget.size);
        const occupied: Rectangle[] = active.map(
          (p) => this.entries.get(p.instanceId)?.bounds ?? p
        );
        if (!found && this.options.nativeBounds) {
          const bounds = await this.options.nativeBounds();
          occupied.push(...bounds.map((r) => screen.screenToDipRect(null, r)));
          if (
            this.closing ||
            (authorized && !authorized()) ||
            this.options.owner(pluginId, widgetId)?.installedAt !== owner.installedAt ||
            this.options.workspace() !== workspace ||
            !this.options.engine()
          )
            throw denied();
        }
        const pin =
          found && this.current(found)
            ? found
            : {
                pluginId,
                widgetId,
                installedAt: owner.installedAt,
                workspace,
                instanceId: 'desktop-' + randomUUID(),
                display: remember(primary),
                ...freeDesktopBounds(work, size, occupied),
              };
        if (found && pin !== found) this.close(found.instanceId);
        if (pin !== found) {
          if (!found && records.length >= 256) throw new Error('请先移除不再使用的桌面组件。');
          await this.options.save([...records.filter((p) => p !== found), pin]);
        }
        try {
          if ((authorized && !authorized()) || !this.current(pin)) throw denied();
          if (this.showing && pin.visible !== false) await this.open(pin);
          if (pin !== found && (!authorized || authorized()) && this.current(pin))
            this.signal(pin, 'created');
        } catch (error) {
          this.close(pin.instanceId);
          if (pin !== found) await this.options.save(records);
          throw error;
        }
      }
      this.options.changed();
      return this.list();
    });
  }

  owns(host: Host, input: RemoteMountInput) {
    const entry = this.entries.get(input.instanceId);
    return (
      !!entry &&
      this.live(entry) &&
      entry.host === host &&
      entry.widget.render === 'remote' &&
      entry.pin.pluginId === input.pluginId &&
      entry.pin.widgetId === input.widgetId
    );
  }
  private require(host: WebContents) {
    const entry = [...this.entries.values()].find((e) => e.host === host);
    if (!entry || !this.live(entry)) throw denied();
    return entry;
  }
  context(host: WebContents): DesktopWebContext {
    const { pin, widget } = this.require(host);
    return {
      pluginId: pin.pluginId,
      instanceId: pin.instanceId,
      widget,
      ...this.options.appearance(),
    };
  }
  remove(host: WebContents) {
    const { pluginId, widgetId } = this.require(host).pin;
    return this.manage({ op: 'remove', pluginId, widgetId }, host);
  }
  async command(host: WebContents, trigger: 'load' | 'action') {
    const entry = this.require(host);
    const { widget, pin } = entry;
    const command =
      trigger === 'load'
        ? widget.dataCommandId
        : trigger === 'action'
          ? widget.actionId
          : undefined;
    if (
      entry.busy ||
      widget.render !== 'declarative' ||
      !command ||
      (trigger === 'action' && (widget.clickThrough || !entry.ready || !entry.win.isVisible()))
    )
      throw denied();
    entry.busy = true;
    try {
      const view = await this.options.execute(
        pin,
        command,
        trigger,
        widget.size ?? { colSpan: 4, rowSpan: 2 }
      );
      this.require(host);
      return cleanView(view);
    } finally {
      entry.busy = false;
    }
  }

  private async anchor(entry: Entry) {
    const engine = this.options.engine();
    if (!engine || !this.live(entry)) throw denied();
    const handle = entry.win.getNativeWindowHandle();
    const hwnd = handle.length >= 8 ? Number(handle.readBigUInt64LE()) : handle.readUInt32LE();
    if (!Number.isSafeInteger(hwnd) || hwnd <= 0) throw denied();
    const reply = (await engine.invoke('runtime.command.invoke', {
      commandId: 'desktop.web.v1',
      awaitResult: true,
      payload: { hwnd },
    })) as { attached?: boolean; showing?: boolean };
    if (!reply?.attached || engine !== this.options.engine() || !this.live(entry))
      throw new Error('桌面窗口挂载失败，请稍后重试。');
    if (!reply.showing) {
      this.setShowing(false);
      return false;
    }
    return true;
  }

  private async open(pin: Stored) {
    const widget = this.current(pin);
    if (this.closing || !this.showing || !widget || !this.options.engine()) throw denied();
    const existing = this.entries.get(pin.instanceId);
    if (existing && this.live(existing)) return;
    this.close(pin.instanceId);
    const { bounds, work, minWidth, minHeight, maxWidth, maxHeight } = fitPin(pin, widget);
    if (work.width < 1 || work.height < 1) throw denied();
    const win = new BrowserWindow({
      ...bounds,
      minWidth,
      minHeight,
      maxWidth,
      maxHeight,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      skipTaskbar: true,
      fullscreenable: false,
      minimizable: false,
      maximizable: false,
      focusable: false,
      title: widget.title,
      webPreferences: {
        preload: path.join(__dirname, 'preload-desktop-widget.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        backgroundThrottling: true,
      },
    });
    const host = win.webContents;
    const entry: Entry = {
      win,
      host,
      pin,
      bounds: win.getBounds(),
      widget,
      busy: false,
      ready: false,
    };
    this.entries.set(pin.instanceId, entry);
    this.applyAppearance(entry, false);
    if (this.entries.size === 1) this.watchDisplays(true);
    host.setWindowOpenHandler(() => ({ action: 'deny' }));
    host.on('will-navigate', (event) => event.preventDefault());
    host.on('will-attach-webview', (event) => event.preventDefault());
    host.on('render-process-gone', () => this.close(pin.instanceId, entry));
    win.on('closed', () => this.close(pin.instanceId, entry));
    const moved = () => {
      if (!entry.ready || !this.live(entry) || this.reflowTimer) return;
      clearTimeout(entry.writing);
      entry.writing = setTimeout(() => {
        if (!this.live(entry)) return;
        const bounds = win.getBounds();
        if (sameBounds(entry.bounds, bounds)) return;
        entry.bounds = bounds;
        const display = remember(screen.getDisplayMatching(bounds));
        Object.assign(pin, bounds, { display });
        void this.enqueue(async () => {
          if (!this.live(entry)) return;
          const records = this.records();
          const stored = records.find((p) => p.instanceId === pin.instanceId);
          if (stored) {
            Object.assign(stored, bounds, { display });
            await this.options.save(records);
            if (this.live(entry)) this.signal(pin, 'updated');
          }
        }).catch(() => {});
        void this.anchor(entry).catch(() => this.close(pin.instanceId, entry));
      }, 350);
    };
    win.on('moved', moved);
    win.on('resized', moved);
    try {
      if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
        const url = MAIN_WINDOW_VITE_DEV_SERVER_URL + '/desktop_widget.html';
        await waitForDevServer(url);
        await win.loadURL(url);
      } else {
        await win.loadFile(
          path.join(__dirname, '../renderer/' + MAIN_WINDOW_VITE_NAME + '/desktop_widget.html')
        );
      }
      if (!(await this.anchor(entry))) return;
      if (widget.clickThrough) win.setIgnoreMouseEvents(true);
      win.showInactive();
      // Transparent windows may finish creation with extra non-client pixels
      // at fractional scale factors. Use the same bounds path on first show
      // and display changes and keep OS rounding out of the saved placement.
      if (!sameBounds(win.getBounds(), entry.bounds) || !sameBounds(entry.bounds, bounds)) {
        const projected = fitPin(pin, widget).bounds;
        if (!sameBounds(win.getBounds(), projected)) win.setBounds(projected, false);
        entry.bounds = win.getBounds();
      }
      entry.ready = true;
      await this.anchor(entry);
      if (this.entries.size > 1 && pin.display && !sameBounds(pin.display.workArea, work))
        this.displaysChanged();
    } catch (error) {
      // Hiding, switching workspaces or disabling a plugin can cancel loadFile/anchor.
      // The saved pin must survive those transitions and no late reply may revive it.
      if (entry.cancelled) return;
      this.close(pin.instanceId, entry);
      throw error;
    }
  }
  private close(id: string, expected?: Entry, cancelled = false) {
    const entry = this.entries.get(id);
    if (!entry || (expected && entry !== expected)) return;
    this.entries.delete(id);
    if (this.entries.size === 0) this.watchDisplays(false);
    entry.cancelled = cancelled;
    clearTimeout(entry.writing);
    this.options.closeHost(entry.host.id);
    if (!entry.win.isDestroyed()) entry.win.destroy();
  }
  closePlugin(id: string) {
    for (const [key, e] of this.entries) if (e.pin.pluginId === id) this.close(key, e, true);
  }
  forgetPlugin(id: string) {
    this.closePlugin(id);
    return this.enqueue(async () => {
      const before = this.records();
      const after = before.filter((row) => row.pluginId !== id);
      if (after.length !== before.length) {
        await this.options.save(after);
        this.options.changed();
      }
    });
  }
  closeAll() {
    for (const [key, entry] of this.entries) this.close(key, entry, true);
  }
  revalidate() {
    for (const [key, e] of this.entries) if (!this.live(e)) this.close(key, e, true);
  }
  private applyAppearance(entry: Entry, notify: boolean) {
    const { theme, surfaceMode } = this.options.appearance();
    const previous = entry.appearance;
    if (previous?.theme === theme && previous.surfaceMode === surfaceMode) return;
    if (previous?.surfaceMode !== surfaceMode && process.platform === 'win32') {
      try {
        entry.win.setBackgroundMaterial(surfaceMode === 'acrylic' ? 'acrylic' : 'none');
      } catch {
        // Transparent desktop windows still have a readable CSS tint without DWM.
      }
    }
    entry.appearance = { theme, surfaceMode };
    if (notify) entry.host.send('desktop:theme', entry.appearance);
  }
  theme() {
    for (const e of this.entries.values()) if (this.live(e)) this.applyAppearance(e, true);
  }
  setShowing(show: boolean) {
    this.showing = show;
    if (!show) this.closeAll();
    else this.restore();
  }
  restore() {
    if (this.closing || !this.showing || !this.options.engine()) return;
    void this.enqueue(async () => {
      if (!this.showing || this.closing) return;
      this.revalidate();
      for (const pin of this.records().filter((p) => p.visible !== false && this.current(p))) {
        if (!this.showing || this.closing || !this.options.engine() || this.entries.size >= 12)
          break;
        try {
          await this.open(pin);
        } catch (error) {
          console.warn('[desktop] 恢复扩展组件失败', pin.widgetId, error);
        }
      }
      this.options.changed();
    });
  }
  dispose() {
    this.closing = true;
    this.closeAll();
  }
}
