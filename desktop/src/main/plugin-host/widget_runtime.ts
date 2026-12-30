import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { View, WebContentsView, type BrowserWindow } from 'electron';
import { isPluginWidgetEntry } from '@guyantools/plugin-sdk';
import type {
  InstalledPluginRecord,
  PluginRuntimeContext,
  PluginViewportBounds,
} from '@/contracts/plugin_host';
import { isDomainIdentifier } from './domain_events';
import { PluginApiError } from './plugin_api_error';
import { capturePluginConsole, type PluginLogSink } from './runtime_logs';
import {
  getPluginResourceRoot,
  getSandboxedPluginWebPreferences,
  securePluginWebContents,
} from './runtime_security';

export interface PluginWidgetMountInput {
  pluginId: string;
  widgetId: string;
  instanceId: string;
  workspaceKey: string;
  bounds: PluginViewportBounds;
  clipBounds?: PluginViewportBounds;
  visible?: boolean;
  dragging?: boolean;
  overlayOpen?: boolean;
  preview?: boolean;
}

export interface PluginWidgetRuntimeContext extends PluginRuntimeContext {
  widgetId: string;
  instanceId: string;
  workspaceKey: string;
}

export interface PluginWidgetRuntimeOptions {
  preloadPath: string;
  getPlugin: (pluginId: string) => InstalledPluginRecord | undefined;
  requireWidgetOwner: (
    workspaceKey: string,
    pluginId: string,
    instanceId: string,
    widgetId: string
  ) => Promise<void> | void;
  registerContext: (webContentsId: number, context: PluginWidgetRuntimeContext) => void;
  unregisterContext: (webContentsId: number) => void;
  logForPlugin?: (pluginId: string) => PluginLogSink;
  onVisibilityChange?: (context: PluginWidgetRuntimeContext, visible: boolean) => void;
  maxViews?: number;
}

interface MountedView {
  clip: View;
  view: WebContentsView;
  id: number;
  context: PluginWidgetRuntimeContext;
  ready: boolean;
  visible: boolean;
  registered: boolean;
  attached: boolean;
}
interface Slot {
  window: BrowserWindow;
  input: PluginWidgetMountInput;
  entry: string;
  root: string;
  mounted?: MountedView;
  cancel: () => void;
}

function validRect(rect: PluginViewportBounds) {
  return (
    rect &&
    [rect.x, rect.y, rect.width, rect.height].every(
      (n) => Number.isFinite(n) && Math.abs(n) <= 1_000_000
    ) &&
    rect.width >= 0 &&
    rect.height >= 0
  );
}

function validate(input: PluginWidgetMountInput) {
  if (
    !input ||
    !isDomainIdentifier(input.pluginId) ||
    !isDomainIdentifier(input.widgetId) ||
    !isDomainIdentifier(input.instanceId) ||
    typeof input.workspaceKey !== 'string' ||
    !input.workspaceKey.trim() ||
    !validRect(input.bounds) ||
    (input.clipBounds !== undefined && !validRect(input.clipBounds)) ||
    [input.visible, input.overlayOpen, input.dragging, input.preview].some(
      (flag) => flag !== undefined && typeof flag !== 'boolean'
    )
  ) {
    throw new PluginApiError('INVALID_INPUT', 'PLUGIN_WIDGET_INPUT_INVALID');
  }
  if (input.preview) throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_WIDGET_PREVIEW_DENIED');
}

function invalidEntry() {
  return new PluginApiError('INVALID_INPUT', 'PLUGIN_WIDGET_ENTRY_INVALID');
}

async function verifiedUrl(root: string, entry: string) {
  const file = path.resolve(root, entry);
  try {
    const [stat, realRoot, realFile] = await Promise.all([
      fs.lstat(file),
      fs.realpath(root),
      fs.realpath(file),
    ]);
    const relative = path.relative(realRoot, realFile);
    if (
      stat.isFile() &&
      relative &&
      relative !== '..' &&
      !relative.startsWith('..' + path.sep) &&
      !path.isAbsolute(relative)
    )
      return pathToFileURL(file).href;
  } catch {
    /* Do not send local file paths to the renderer. */
  }
  throw invalidEntry();
}

/** Each slot reserves quota before async ownership checks and owns exactly one isolated view. */
export class PluginWidgetRuntime {
  private readonly slots = new Set<Slot>();
  private readonly limit: number;
  private disposed = false;

  constructor(private readonly options: PluginWidgetRuntimeOptions) {
    this.limit = options.maxViews ?? 8;
    if (!Number.isSafeInteger(this.limit) || this.limit < 1)
      throw new RangeError('PLUGIN_WIDGET_VIEW_LIMIT');
  }

  private find(window: BrowserWindow, instanceId: string) {
    for (const slot of this.slots)
      if (slot.window === window && slot.input.instanceId === instanceId) return slot;
  }

  private resolve(input: PluginWidgetMountInput) {
    const record = this.options.getPlugin(input.pluginId);
    if (
      !record?.enabled ||
      record.manifest.id !== input.pluginId ||
      ['disabled', 'errored', 'incompatible'].includes(record.status)
    )
      throw new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_WIDGET_INACTIVE');
    const { manifest } = record;
    if (
      !manifest.permissions.includes('ui.contribute') ||
      !record.approvedPermissions.includes('ui.contribute')
    )
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_WIDGET_DENIED');
    const widget = manifest.contributes.widgets?.find((w) => w.id === input.widgetId);
    if (
      !widget ||
      (widget.target ?? 'home') !== 'home' ||
      widget.render !== 'custom' ||
      !isPluginWidgetEntry(widget.entry) ||
      !['ui', 'hybrid'].includes(manifest.runtime) ||
      !manifest.entry.ui ||
      !record.resolvedEntryPaths.ui ||
      path.isAbsolute(manifest.entry.ui) ||
      manifest.entry.ui.split(/[\x5c/]/).includes('..')
    )
      throw invalidEntry();
    const root = getPluginResourceRoot(record, 'ui');
    if (path.resolve(root, manifest.entry.ui) !== record.resolvedEntryPaths.ui)
      throw invalidEntry();
    return { record, entry: widget.entry, root };
  }

  private check(slot: Slot) {
    if (!this.slots.has(slot) || slot.window.isDestroyed())
      throw new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_WIDGET_CLOSED');
    const { record, entry, root } = this.resolve(slot.input);
    if (entry !== slot.entry || root !== slot.root) throw invalidEntry();
    if (
      slot.mounted?.context.permissions.some(
        (p) => !record.approvedPermissions.includes(p) || !record.manifest.permissions.includes(p)
      )
    )
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_WIDGET_PERMISSION_CHANGED');
    return record;
  }

  async mount(window: BrowserWindow, input: PluginWidgetMountInput): Promise<void> {
    validate(input);
    if (this.disposed || window.isDestroyed())
      throw new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_WIDGET_CLOSED');
    const { entry, root } = this.resolve(input);
    const previous = this.find(window, input.instanceId);
    if (previous) {
      this.match(previous, input);
      this.remove(previous);
    }
    if (this.slots.size >= this.limit)
      throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_WIDGET_VIEW_LIMIT');
    let rejectMount!: (reason: PluginApiError) => void;
    const cancelled = new Promise<never>((_, reject) => {
      rejectMount = reject;
    });
    const slot: Slot = {
      window,
      input: structuredClone(input),
      entry,
      root,
      cancel: () => rejectMount(new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_WIDGET_CLOSED')),
    };
    this.watch(slot);
    this.slots.add(slot);
    const timer = setTimeout(
      () => rejectMount(new PluginApiError('TOOL_FAILED', 'PLUGIN_WIDGET_LOAD_TIMEOUT')),
      15_000
    );
    try {
      await Promise.race([this.open(slot), cancelled]);
    } catch (error) {
      this.remove(slot);
      if (error instanceof PluginApiError) throw error;
      throw new PluginApiError('TOOL_FAILED', 'PLUGIN_WIDGET_LOAD_FAILED');
    } finally {
      clearTimeout(timer);
    }
  }

  private async open(slot: Slot) {
    const { workspaceKey, pluginId, instanceId, widgetId } = slot.input;
    const requireOwner = () =>
      this.options.requireWidgetOwner(workspaceKey, pluginId, instanceId, widgetId);
    await requireOwner();
    this.check(slot);
    const url = await verifiedUrl(slot.root, slot.entry);
    const record = this.check(slot);
    const pageId = '__widget__:' + widgetId;
    const context: PluginWidgetRuntimeContext = {
      pluginId,
      widgetId,
      instanceId,
      workspaceKey,
      pageId,
      trustLevel: record.manifest.trustLevel,
      runtime: record.manifest.runtime,
      permissions: record.approvedPermissions.filter((p) =>
        record.manifest.permissions.includes(p)
      ),
    };
    const clip = new View();
    const view = new WebContentsView({
      webPreferences: getSandboxedPluginWebPreferences(this.options.preloadPath, pluginId, pageId),
    });
    const contents = view.webContents;
    const mounted: MountedView = {
      clip,
      view,
      id: contents.id,
      context,
      registered: false,
      attached: false,
      ready: false,
      visible: false,
    };
    slot.mounted = mounted;
    view.setVisible(false);
    clip.setVisible(false);
    securePluginWebContents(contents, slot.root, null);
    const log = this.options.logForPlugin?.(pluginId);
    if (log) capturePluginConsole(contents, log);
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.once('destroyed', () => this.remove(slot));
    contents.once('render-process-gone', () => this.remove(slot));
    mounted.registered = true;
    this.options.registerContext(mounted.id, context);
    this.check(slot);
    await contents.loadURL(url);
    this.check(slot);
    await requireOwner();
    this.check(slot);
    clip.addChildView(view);
    slot.window.contentView.addChildView(clip);
    mounted.attached = true;
    mounted.ready = true;
    this.layout(slot);
  }

  private match(slot: Slot, input: PluginWidgetMountInput) {
    if (
      slot.input.pluginId !== input.pluginId ||
      slot.input.widgetId !== input.widgetId ||
      slot.input.workspaceKey !== input.workspaceKey
    )
      throw new PluginApiError('OWNER_MISMATCH', 'PLUGIN_WIDGET_OWNER_MISMATCH');
  }

  update(window: BrowserWindow, input: PluginWidgetMountInput): void {
    const slot = this.find(window, input?.instanceId);
    if (!slot) return;
    this.match(slot, input);
    try {
      validate(input);
      slot.input = structuredClone(input);
      this.layout(slot);
    } catch (error) {
      this.remove(slot);
      throw error;
    }
  }

  setVisible(window: BrowserWindow, instanceId: string, visible: boolean): void {
    const slot = this.find(window, instanceId);
    if (slot) this.update(window, { ...slot.input, visible });
  }

  private layout(slot: Slot) {
    this.check(slot);
    const { window, mounted, input } = slot;
    if (!mounted?.ready) return;
    const { bounds, clipBounds } = input;
    const [width, height] = window.getContentSize();
    const clip = clipBounds ?? bounds;
    const x = Math.ceil(Math.max(0, bounds.x, clip.x));
    const y = Math.ceil(Math.max(0, bounds.y, clip.y));
    const right = Math.floor(Math.min(width, bounds.x + bounds.width, clip.x + clip.width));
    const bottom = Math.floor(Math.min(height, bounds.y + bounds.height, clip.y + clip.height));
    const visible =
      right > x &&
      bottom > y &&
      input.visible !== false &&
      !input.dragging &&
      !input.overlayOpen &&
      window.isVisible() &&
      !window.isMinimized();
    if (visible) {
      // Offset a full-size viewport within the clipped parent to avoid reflow on scroll.
      mounted.clip.setBounds({ x, y, width: right - x, height: bottom - y });
      mounted.view.setBounds({
        x: Math.floor(bounds.x) - x,
        y: Math.floor(bounds.y) - y,
        width: Math.ceil(bounds.width),
        height: Math.ceil(bounds.height),
      });
    }
    if (mounted.visible === visible) return;
    mounted.view.setVisible(visible);
    mounted.clip.setVisible(visible);
    this.notify(mounted, visible);
  }

  private notify(mounted: MountedView, visible: boolean) {
    mounted.visible = visible;
    try {
      this.options.onVisibilityChange?.(mounted.context, visible);
    } catch {
      /* A notification cannot retain a destroyed view. */
    }
  }

  private readonly unwatch = new Map<BrowserWindow, () => void>();
  private watch({ window }: Slot) {
    if (this.unwatch.has(window)) return;
    const refresh = () => {
      for (const slot of this.slots) {
        if (slot.window !== window) continue;
        try {
          this.layout(slot);
        } catch {
          this.remove(slot);
        }
      }
    };
    const close = () => this.closeAll(window);
    const navigate = ({
      isMainFrame,
      isSameDocument,
    }: Electron.WebContentsDidStartNavigationEventParams) => {
      if (isMainFrame && !isSameDocument) close();
    };
    const contents = window.webContents;
    window.on('resize', refresh);
    window.on('show', refresh);
    window.on('hide', refresh);
    window.on('minimize', refresh);
    window.on('restore', refresh);
    window.on('closed', close);
    contents.on('render-process-gone', close);
    contents.on('did-start-navigation', navigate);
    this.unwatch.set(window, () => {
      window.off('resize', refresh);
      window.off('show', refresh);
      window.off('hide', refresh);
      window.off('minimize', refresh);
      window.off('restore', refresh);
      window.off('closed', close);
      contents.off('render-process-gone', close);
      contents.off('did-start-navigation', navigate);
    });
  }

  getRuntimeContext(webContentsId: number): PluginWidgetRuntimeContext | undefined {
    for (const slot of this.slots) {
      if (slot.mounted?.id !== webContentsId) continue;
      try {
        this.check(slot);
        return slot.mounted.context;
      } catch {
        this.remove(slot);
      }
    }
  }

  private remove(slot: Slot) {
    if (!this.slots.delete(slot)) return;
    const { window, mounted } = slot;
    slot.cancel();
    if (![...this.slots].some((other) => other.window === window)) {
      this.unwatch.get(window)?.();
      this.unwatch.delete(window);
    }
    if (!mounted) return;
    const { clip, view, id } = mounted;
    if (mounted.visible) this.notify(mounted, false);
    try {
      if (mounted.registered) this.options.unregisterContext(id);
    } finally {
      try {
        if (mounted.attached && !window.isDestroyed()) window.contentView.removeChildView(clip);
      } finally {
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
    }
  }

  close(window: BrowserWindow, instanceId: string): void {
    const slot = this.find(window, instanceId);
    if (slot) this.remove(slot);
  }

  clearPlugin(pluginId: string): void {
    for (const slot of this.slots) if (slot.input.pluginId === pluginId) this.remove(slot);
  }

  closeAll(window?: BrowserWindow): void {
    for (const slot of this.slots) if (!window || slot.window === window) this.remove(slot);
  }

  dispose(): void {
    this.disposed = true;
    this.closeAll();
  }
}
