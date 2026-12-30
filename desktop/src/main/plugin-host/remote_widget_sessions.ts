import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import type { DesktopWebAppearance } from '@/contracts/desktop_widgets';
import {
  applyRemoteFrame,
  validateRemoteInput,
  isRemoteExternalUrl,
  REMOTE_UI_LIMITS,
  type RemoteFrame,
  type RemoteInput,
  type RemoteHostMessage,
  type RemoteMountInput,
  type RemoteKnowledgeEditorMount,
  type RemoteTree,
  type RemoteNode,
  type RemoteComponentAction,
  type RemoteFileSelection,
} from '@guyantools/plugin-sdk';
import {
  isEmbeddedOnlyPluginPage,
  type InstalledPluginRecord,
  type PluginSplashAnimationSourceDescriptor,
} from '@/contracts/plugin_host';
import type { RemoteSessionMetrics } from '@/contracts/plugin_runtime_metrics';
import {
  lifecycleClock,
  type LifecycleClock,
  type PluginActivationManager,
} from './activation_manager';
import {
  RemoteWidgetSnapshotCache,
  type SnapshotBudget,
  type SnapshotScope,
} from './remote_widget_snapshot_cache';
import {
  captureIntent,
  rebindIntent,
  WidgetRestoreQueue,
  type ColdIntent,
  type RestoreReason,
} from './remote_widget_lifecycle';
import type { PluginAuditStore } from './audit_store';
import type { PluginQuotaService } from './quota';
import type { WorkspaceService } from './services/workspace_service';
import { PluginApiError } from './plugin_api_error';
import { readRemoteAsset } from './remote_widget_assets';
import type { MotionProjectRequest, MotionProjectResult } from '../../contracts/splash';

type Endpoint = Pick<WebContents, 'id' | 'send' | 'isDestroyed'>;
interface Options {
  clock?: LifecycleClock;
  cacheLimits?: Partial<SnapshotBudget>;
  snapshotVersion?(pluginId: string, instanceId: string): string | number;
  canCache?(pluginId: string, instanceId: string): boolean;
  host(): Endpoint | undefined;
  /** Additional trusted host shells, such as standalone plugin windows. */
  hosts?(): readonly Endpoint[];
  /** Only host-created desktop windows may own a desktop instance. */
  desktopOwner?(host: Endpoint, input: RemoteMountInput): boolean;
  worker(pluginId: string): Endpoint | undefined;
  record(pluginId: string): InstalledPluginRecord | undefined;
  workspaceKey(): string;
  appearance(): DesktopWebAppearance & { locale: string };
  workspace: Pick<WorkspaceService, 'requireWidgetOwner' | 'requireActive'>;
  activation: Pick<PluginActivationManager, 'acquire'>;
  audit: Pick<PluginAuditStore, 'record'>;
  quota: Pick<PluginQuotaService, 'remoteSession'>;
  openLink?(url: string): Promise<void>;
  motionSource?(
    record: InstalledPluginRecord,
    pageId: string
  ): PluginSplashAnimationSourceDescriptor | undefined;
  motionAccess?(
    hostId: number,
    source: PluginSplashAnimationSourceDescriptor,
    request: MotionProjectRequest,
    active: () => boolean
  ): Promise<MotionProjectResult>;
  pickFiles?(
    pluginId: string,
    hostId: number,
    options: { accept: string; multiple: boolean },
    authorize: () => Promise<unknown>
  ): Promise<RemoteFileSelection[]>;
  onPageSessionCreated?: (info: RemotePageSessionInfo) => void | Promise<void>;
  onClosed?: (
    remoteSessionId: string,
    reason?: string,
    knowledgeEditor?: RemoteKnowledgeEditorMount
  ) => void;
}
export interface RemotePageSessionInfo {
  remoteSessionId: string;
  pluginId: string;
  pageId: string;
  pageTarget?: string;
  hostId: number;
  workerRuntimeId: number;
  workspaceKey: string;
  knowledgeEditor?: RemoteKnowledgeEditorMount;
}
interface PageMountInput {
  pluginId: string;
  pageId: string;
  pageTarget?: string;
  width: number;
  height: number;
  knowledgeEditor?: RemoteKnowledgeEditorMount;
}
interface Session {
  desktop?: boolean;
  pageId?: string;
  pageTarget?: string;
  lifetime: AbortController;
  id: string;
  input: RemoteMountInput;
  workspace: string;
  host: Endpoint;
  hostId: number;
  worker?: Endpoint;
  binding?: string;
  scope?: SnapshotScope;
  grace?: NodeJS.Timeout;
  expiry?: NodeJS.Timeout;
  wakeTimer?: NodeJS.Timeout;
  frameTimer?: NodeJS.Timeout;
  edited?: boolean;
  waking?: boolean;
  interrupted?: boolean;
  confirm?: boolean;
  intent?: ColdIntent;
  cached?: boolean;
  mounted: boolean;
  startedAt: number;
  metrics: Omit<RemoteSessionMetrics, 'instanceId' | 'nodeCount'>;
  release?: () => void;
  tree?: RemoteTree;
  interactive: boolean;
  sequence: number;
  unacked: number[];
  syncing: boolean;
  tail: Promise<void>;
  pending: number;
  consume: ReturnType<PluginQuotaService['remoteSession']>;
}
const denied = () => new PluginApiError('PERMISSION_DENIED', 'REMOTE_SESSION_DENIED');
const invalid = () => new PluginApiError('INVALID_INPUT', 'REMOTE_MESSAGE_INVALID');
const MAX_SESSION_DETAILS = 32;
function nodeCount(node: RemoteNode): number {
  let count = 1;
  for (const child of node.children ?? []) count += nodeCount(child);
  return count;
}

function references(node: RemoteNode, asset: string): boolean {
  return (
    ((node.tag === 'img' || node.tag === 'gt-image') && node.props?.src === asset) ||
    !!node.children?.some((child) => references(child, asset))
  );
}
function hasMotionCanvas(node: RemoteNode): boolean {
  return node.tag === 'gt-motion-canvas' || !!node.children?.some(hasMotionCanvas);
}
function enabledNode(node: RemoteNode, id: number): RemoteNode | undefined {
  if ([node.props?.disabled, node.props?.hidden, node.props?.['aria-disabled']]
    .some((value) => value === true || value === 'true' || value === '')) return;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const result = enabledNode(child, id);
    if (result) return result;
  }
}

export class RemoteWidgetSessions {
  private readonly sessions = new Map<string, Session>();
  private stopped = false;
  private readonly bindings = new Map<string, Session>();
  private readonly fileDialogs = new Set<string>();
  private readonly clock: LifecycleClock;
  private readonly cache: RemoteWidgetSnapshotCache;
  private readonly queue: WidgetRestoreQueue;
  constructor(private readonly options: Options) {
    this.clock = options.clock ?? lifecycleClock;
    this.cache = new RemoteWidgetSnapshotCache(options.cacheLimits, this.clock);
    this.queue = new WidgetRestoreQueue(this.clock);
  }

  private isHost(endpoint: Endpoint) {
    if (endpoint === this.options.host()) return true;
    return this.options.hosts?.().some((candidate) => candidate === endpoint) === true;
  }
  cacheMetrics() {
    return { ...this.cache.metrics(), restore: this.queue.metrics() };
  }
  memoryPressure() {
    this.cache.pressure();
    this.discardEvicted();
  }

  // An evicted, hidden view must also drop its decoded images. Never tear down a
  // visible DOM or an active editor merely to meet the cache budget.
  private discardEvicted() {
    for (const s of this.sessions.values()) {
      if (!s.cached || s.metrics.visible || this.cache.has(s.scope!)) continue;
      s.cached = false;
      if (!s.waking) this.freeze(s);
    }
  }

  count(pluginId: string) {
    let count = 0;
    for (const s of this.sessions.values()) if (s.input.pluginId === pluginId && s.mounted) count++;
    return count;
  }

  metrics(pluginId: string): RemoteSessionMetrics[] {
    const rows: RemoteSessionMetrics[] = [];
    for (const s of this.sessions.values()) {
      if (!s.mounted || s.input.pluginId !== pluginId) continue;
      const { instanceId } = s.input;
      rows.push({
        ...s.metrics,
        // Layout IDs are arbitrary strings. Do not surface paths or free-form content.
        instanceId: /^[a-zA-Z0-9_-]{1,64}$/.test(instanceId) ? instanceId : '#' + (rows.length + 1),
        nodeCount: s.tree ? nodeCount(s.tree.root) : 0,
      });
      if (rows.length === MAX_SESSION_DETAILS) break;
    }
    return rows;
  }

  private audit(s: Session, operation: string, result: 'allowed' | 'denied') {
    this.options.audit.record({
      pluginId: s.input.pluginId,
      runtime: 'worker',
      operation: 'remote-ui.' + operation,
      result,
    });
  }

  private current(s: Session) {
    const { pluginId, widgetId } = s.input;
    if (
      this.stopped ||
      this.sessions.get(s.id) !== s ||
      !s.workspace ||
      s.workspace !== this.options.workspaceKey() ||
      !(s.desktop ? this.options.desktopOwner?.(s.host, s.input) : this.isHost(s.host)) ||
      s.host.isDestroyed() ||
      (s.worker && (s.worker.isDestroyed() || s.worker !== this.options.worker(pluginId)))
    )
      throw denied();
    const record = this.options.record(pluginId);
    if (!record?.enabled || record.status !== 'enabled')
      throw new PluginApiError('PLUGIN_DISABLED', 'REMOTE_PLUGIN_INACTIVE');
    const { manifest } = record;
    const widget = !s.pageId
      ? manifest.contributes.widgets?.find((item) => item.id === widgetId)
      : undefined;
    if (
      manifest.id !== pluginId ||
      !manifest.permissions.includes('ui.contribute') ||
      !record.approvedPermissions.includes('ui.contribute') ||
      !['worker', 'hybrid'].includes(manifest.runtime) ||
      (manifest.workerRuntime === 'pooled'
        ? manifest.executionApiVersion !== 1
        : manifest.executionApiVersion !== undefined) ||
      !manifest.entry.worker
    )
      throw denied();
    if (s.pageId) {
      const page = manifest.contributes.pages?.find((item) => item.id === s.pageId);
      if (
        manifest.workerRuntime !== 'pooled' ||
        !page ||
        isEmbeddedOnlyPluginPage(record, s.pageId)
      )
        throw denied();
    } else if (s.desktop) {
      const declared = manifest.contributes.desktopWidgets?.find((item) => item.id === widgetId);
      if (
        manifest.runtime !== 'worker' ||
        manifest.trustLevel !== 'sandboxed' ||
        manifest.workerRuntime !== 'pooled' ||
        declared?.render !== 'remote' ||
        !declared.entry ||
        s.input.knowledgeEditor
      )
        throw denied();
    } else if (
      widget?.render !== 'remote' ||
      widget.target !== 'home' ||
      widget.remoteUiVersion !== 1 ||
      !widget.entry
    ) {
      throw denied();
    }
    const { instanceId } = s.input;
    const version = JSON.stringify([
      record.packageSha256,
      record.installedAt,
      record.updatedAt,
      manifest.version,
      s.desktop ? manifest.contributes.desktopWidgets?.find((item) => item.id === widgetId) : null,
      s.pageId,
      widget?.entry,
      widget?.layout,
      widget?.responsiveSizes,
      manifest.workerRuntime,
      manifest.executionApiVersion,
      manifest.entry.worker,
      manifest.runtime,
      [...record.approvedPermissions].sort(),
      !s.pageId && this.options.snapshotVersion?.(pluginId, instanceId),
      !s.pageId && this.options.canCache?.(pluginId, instanceId),
    ]);
    if (s.scope && s.scope.version !== version) throw denied();
    s.scope ??= { workspace: s.workspace, pluginId, instanceId, widgetId, version };
    return record;
  }

  private async authorize(s: Session) {
    try {
      this.current(s);
      const { pluginId, instanceId, widgetId } = s.input;
      if (!s.pageId && !s.desktop)
        await this.options.workspace.requireWidgetOwner(
          s.workspace,
          pluginId,
          instanceId,
          widgetId
        );
      await this.options.workspace.requireActive(s.workspace);
      return this.current(s);
    } catch (error) {
      this.close(s, 'authorization');
      throw error;
    }
  }

  async mount(host: Endpoint, input: RemoteMountInput) {
    if (typeof input?.widgetId === 'string' && input.widgetId.startsWith('page:')) throw denied();
    return this.mountSurface(host, input);
  }

  async mountDesktop(host: Endpoint, input: RemoteMountInput) {
    if (!input || input.knowledgeEditor || !this.options.desktopOwner?.(host, input))
      throw denied();
    return this.mountSurface(host, input, undefined, undefined, true);
  }

  async mountPage(host: Endpoint, input: PageMountInput): Promise<string> {
    const { pluginId, pageId, pageTarget, width, height, knowledgeEditor } = input ?? {};
    if (typeof pageId !== 'string' || !pageId.trim() || pageId.length > 256) throw invalid();
    if (pageTarget !== undefined && (typeof pageTarget !== 'string' || pageTarget.length > 256))
      throw invalid();
    return this.mountSurface(
      host,
      {
        pluginId,
        widgetId: 'page:' + pageId,
        instanceId: randomUUID(),
        width,
        height,
        colSpan: 12,
        rowSpan: 12,
        ...(knowledgeEditor ? { knowledgeEditor } : {}),
      },
      pageId,
      pageTarget
    );
  }

  private async mountSurface(
    host: Endpoint,
    input: RemoteMountInput,
    pageId?: string,
    pageTarget?: string,
    desktop = false
  ) {
    if (
      this.stopped ||
      !(desktop ? this.options.desktopOwner?.(host, input) : this.isHost(host))
    )
      throw denied();
    const { pluginId, instanceId, widgetId, width, height, colSpan, rowSpan, knowledgeEditor } = input ?? {};
    if (
      ![pluginId, instanceId, pageId ?? widgetId].every(
        (id) => typeof id === 'string' && id.trim() && id.length <= 256
      )
    )
      throw invalid();
    const id = randomUUID();
    const size = { width, height, colSpan, rowSpan };
    validateRemoteInput({ type: 'resize', sessionId: id, ...size });
    const workspace = this.options.workspaceKey();
    const s: Session = {
      id,
      desktop,
      pageId,
      pageTarget,
      lifetime: new AbortController(),
      input: { pluginId, instanceId, widgetId, ...size, ...(knowledgeEditor ? { knowledgeEditor } : {}) },
      workspace,
      host,
      hostId: host.id,
      mounted: false,
      startedAt: performance.now(),
      metrics: { visible: true, snapshots: 0, patches: 0, bytes: 0, resyncs: 0, discarded: 0 },
      interactive: true,
      sequence: -1,
      unacked: [],
      syncing: false,
      tail: Promise.resolve(),
      pending: 0,
      consume: this.options.quota.remoteSession(),
    };
    // Track pending mounts too, so an intervening revoke or A -> B -> A switch cancels them.
    this.sessions.set(id, s);
    try {
      await this.authorize(s);
      this.current(s);
      const cached = !pageId && !desktop && this.cache.get(s.scope!);
      if (!cached) await this.connect(s, id);
      this.current(s);
      if (pageId && this.options.onPageSessionCreated) {
        await this.options.onPageSessionCreated({
          remoteSessionId: s.id,
          pluginId,
          pageId,
          ...(pageTarget ? { pageTarget } : {}),
          hostId: s.hostId,
          workerRuntimeId: s.worker?.id ?? 0,
          workspaceKey: s.workspace,
          knowledgeEditor: s.input.knowledgeEditor,
        });
      }
      for (const old of this.sessions.values()) {
        // Map insertion order is request order. A slow older mount must never replace a newer one.
        if (old === s) break;
        if (
          !pageId &&
          !old.pageId &&
          !!old.desktop === desktop &&
          old.workspace === workspace &&
          old.input.instanceId === instanceId
        )
          this.close(old, 'replaced');
      }
      s.mounted = true;
      if (cached) {
        s.cached = true;
        this.cache.visible(s.scope!, true);
        this.showFrozen(s, cached);
      } else this.sendMount(s);
      this.audit(s, 'mount', 'allowed');
      return id;
    } catch (error) {
      this.close(s, 'mount');
      throw error;
    }
  }

  private async hold(s: Session) {
    if (s.release) return;
    const { pluginId, widgetId } = s.input;
    const binding = s.binding;
    const release = await this.options.activation.acquire(
      pluginId,
      s.pageId ? `onPage:${s.pageId}` : `onWidgetVisible:${widgetId}`,
      {
        kind: 'visible',
        owner: s.id,
        reason: s.pageId ? 'page' : 'widget',
        signal: s.lifetime.signal,
      }
    );
    if (!this.sessions.has(s.id) || s.binding !== binding || s.release) {
      release();
      if (!s.release) throw denied();
      return;
    }
    s.release = release;
  }

  private release(s: Session) {
    s.release?.();
    s.release = undefined;
  }

  private async connect(s: Session, binding: string) {
    await this.hold(s);
    s.worker = this.options.worker(s.input.pluginId);
    if (!s.worker) throw new PluginApiError('TOOL_UNAVAILABLE', 'REMOTE_WORKER_UNAVAILABLE');
    await this.authorize(s);
    this.current(s);
    s.binding = binding;
    this.bindings.set(binding, s);
  }

  private sendMount(s: Session) {
    this.watchCommit(s);
    this.deliver(s, {
      type: 'mount',
      version: 1,
      ...s.input,
      ...(s.pageTarget ? { pageTarget: s.pageTarget } : {}),
      ...this.options.appearance(),
      sessionId: s.id,
      visible: s.metrics.visible,
      interactive: s.interactive,
      supportsContextMenu: true,
    });
  }

  private deliver(s: Session, message: RemoteHostMessage) {
    try {
      if (!s.worker || !s.binding) throw denied();
      s.worker.send('plugin-runtime:remote-ui:message', { ...message, sessionId: s.binding });
    } catch (error) {
      this.close(s, 'worker');
      throw error;
    }
  }

  // This host-only control envelope is never accepted as a RemoteFrame from workers.
  private notify(
    s: Session,
    state: 'frozen' | 'waking' | 'connected' | 'confirm' | 'detached' | 'stale',
    data: object = {}
  ) {
    try {
      s.host.send('plugin-host:remote-ui:frame', {
        type: 'connection',
        sessionId: s.id,
        state,
        ...data,
      });
    } catch {
      this.close(s, 'host');
    }
  }

  private detach(s: Session) {
    this.clearTimer(s, 'frameTimer');
    const { worker, binding } = s;
    if (binding) this.bindings.delete(binding);
    s.worker = undefined;
    s.binding = undefined;
    s.tree = undefined;
    s.unacked = [];
    s.syncing = false;
    try {
      if (s.mounted && worker && binding && !worker.isDestroyed())
        worker.send('plugin-runtime:remote-ui:message', { type: 'dispose', sessionId: binding });
    } catch {
      /* Worker already exited. */
    }
    this.release(s);
  }

  private watchCommit(s: Session) {
    if (s.pageId || s.frameTimer !== undefined || s.waking || !s.metrics.visible) return;
    const timer = this.clock.setTimeout(() => {
      if (s.frameTimer === timer) this.close(s, 'commit-timeout');
    }, 15000);
    s.frameTimer = timer;
  }

  private clearTimer(s: Session, key: 'grace' | 'expiry' | 'wakeTimer' | 'frameTimer') {
    const timer = s[key];
    if (timer !== undefined) this.clock.clearTimeout(timer);
    s[key] = undefined;
  }

  private showFrozen(
    s: Session,
    cached: NonNullable<ReturnType<RemoteWidgetSnapshotCache['get']>>
  ) {
    const { tree, committedAt, stale } = cached;
    this.notify(s, 'frozen', { tree, committedAt, stale });
    this.scheduleExpiry(s, cached);
  }

  private scheduleExpiry(
    s: Session,
    cached: { expiresAt: number; scheduled: boolean; committedAt: number }
  ) {
    this.clearTimer(s, 'expiry');
    if (!s.metrics.visible || !this.sessions.has(s.id)) return;
    const { expiresAt, scheduled, committedAt } = cached;
    if (expiresAt <= this.clock.now() && !s.binding) return this.restore(s, 'visible');
    const timer = this.clock.setTimeout(
      () => {
        if (timer !== s.expiry || !this.sessions.has(s.id)) return;
        s.expiry = undefined;
        try {
          this.current(s);
        } catch {
          this.close(s, 'authorization');
          return;
        }
        this.notify(s, 'stale', { committedAt });
        if (s.metrics.visible && this.sessions.has(s.id)) {
          // A sibling or playback may keep the plugin running across several deadlines.
          // Rotate this binding only; never terminate or duplicate the shared worker.
          if (s.binding) this.detach(s);
          this.restore(s, scheduled ? 'scheduled' : 'visible');
        }
      },
      Math.max(0, expiresAt - this.clock.now())
    );
    s.expiry = timer;
  }

  private freeze(s: Session) {
    this.clearTimer(s, 'grace');
    const cached = s.cached && this.cache.get(s.scope!);
    this.detach(s);
    if (cached) this.showFrozen(s, cached);
    else {
      s.cached = false;
      this.notify(s, 'detached');
    }
  }

  /** Must run before router teardown, not on crash, permission loss or HMR. */
  freezePlugin(pluginId: string) {
    for (const s of this.sessions.values()) {
      if (s.pageId || s.input.pluginId !== pluginId || !s.mounted || !s.binding) continue;
      try {
        this.current(s);
      } catch {
        this.close(s, 'authorization');
        continue;
      }
      this.freeze(s);
    }
  }

  private watchWake(s: Session) {
    if (s.wakeTimer !== undefined || !s.waking || !s.metrics.visible) return;
    const timer = this.clock.setTimeout(() => {
      if (s.waking && s.wakeTimer === timer) this.close(s, 'wake-timeout');
    }, 15000);
    s.wakeTimer = timer;
  }

  private restore(s: Session, reason: RestoreReason) {
    if (this.stopped || !this.sessions.has(s.id) || s.binding) return;
    if (s.waking) return;
    this.clearTimer(s, 'expiry');
    s.waking = true;
    this.notify(s, 'waking');
    if (!this.sessions.has(s.id)) return;
    this.watchWake(s);
    this.queue.enqueue(s.id, reason, async () => {
      try {
        await this.authorize(s);
        await this.connect(s, randomUUID());
        this.current(s);
        this.sendMount(s);
        if (!s.metrics.visible) this.startGrace(s);
      } catch (error) {
        this.close(s, 'wake');
        throw error;
      }
    });
  }

  private startGrace(s: Session) {
    if (s.binding && !s.edited && s.grace === undefined) {
      const timer = this.clock.setTimeout(() => {
        if (s.grace !== timer || s.metrics.visible || !this.sessions.has(s.id)) return;
        try {
          this.current(s);
        } catch {
          this.close(s, 'authorization');
          return;
        }
        this.clearTimer(s, 'wakeTimer');
        s.waking = false;
        this.freeze(s);
      }, 30000);
      s.grace = timer;
    }
  }

  private visibility(s: Session, visible: boolean, interactive: boolean) {
    const changed = visible !== s.metrics.visible;
    s.metrics.visible = visible;
    s.interactive = visible && interactive;
    if (s.pageId) {
      this.deliver(s, { type: 'visibility', sessionId: s.id, visible, interactive: s.interactive });
      return;
    }
    this.cache.visible(s.scope!, visible);
    if (!visible) {
      this.clearTimer(s, 'frameTimer');
      if (s.intent) {
        s.intent = undefined;
        s.confirm = true;
      }
      this.clearTimer(s, 'expiry');
      this.clearTimer(s, 'wakeTimer');
      this.startGrace(s);
    } else if (changed) {
      this.clearTimer(s, 'grace');
      this.watchWake(s);
      if (s.binding && (!s.tree || s.unacked.length || s.syncing)) this.watchCommit(s);
      if (s.binding && s.cached) {
        const cached = this.cache.peek(s.scope!);
        if (cached?.scheduled) this.scheduleExpiry(s, cached);
      }
      if (!s.binding && !s.waking) {
        const cached = s.cached && this.cache.get(s.scope!);
        if (!cached) this.restore(s, 'visible');
        else this.showFrozen(s, cached);
      }
    }
    if (s.binding)
      this.deliver(s, { type: 'visibility', sessionId: s.id, visible, interactive: s.interactive });
  }

  private committed(s: Session) {
    this.clearTimer(s, 'frameTimer');
    const tree = s.tree!;
    if (s.waking) {
      const intent = s.intent;
      // Consume before delivery; a failed send has an unknown result and is never retried.
      s.intent = undefined;
      s.waking = false;
      this.clearTimer(s, 'wakeTimer');
      const event =
        intent &&
        s.interactive &&
        intent.sessionId === s.id &&
        intent.instanceId === s.input.instanceId
          ? rebindIntent(tree, intent, this.clock.now())
          : undefined;
      if (event) {
        validateRemoteInput(event, tree);
        this.deliver(s, event);
      }
      this.notify(s, s.confirm || (intent && !event) ? 'confirm' : 'connected');
      s.confirm = false;
    }
    if (!this.sessions.has(s.id)) return;
    if (s.pageId) return;
    s.cached =
      !s.edited &&
      !s.desktop &&
      this.options.canCache?.(s.input.pluginId, s.input.instanceId) !== false &&
      this.cache.put(s.scope!, tree, s.metrics.visible);
    if (s.cached) {
      this.release(s);
      this.discardEvicted();
      const cached = this.cache.peek(s.scope!);
      if (cached?.scheduled && s.metrics.visible) this.scheduleExpiry(s, cached);
    }
  }

  // Serialize async ownership checks per instance. Never let a stalled card block a sibling.
  private run<T>(
    s: Session,
    kind: 'frame' | 'input' | 'asset',
    task: (record: InstalledPluginRecord) => T
  ): Promise<T> {
    if (s.pending >= 32 || !s.consume(kind)) {
      this.close(s, 'quota');
      throw new PluginApiError('QUOTA_EXCEEDED', 'REMOTE_SESSION_QUOTA');
    }
    s.pending++;
    const result = s.tail
      .then(async () => {
        await this.authorize(s);
        return task(this.current(s));
      })
      .finally(() => {
        s.pending--;
      });
    s.tail = result.then(
      (): void => {},
      (): void => {}
    );
    return result;
  }

  private coldInput(
    s: Session,
    message: Extract<RemoteInput, { type: 'event' }>,
    receivedAt: number
  ) {
    const cached = s.cached && this.cache.get(s.scope!);
    s.intent = cached
      ? captureIntent(cached.tree, message, s.input.instanceId, receivedAt)
      : undefined;
    s.confirm = !s.intent;
    this.restore(s, 'interaction');
  }

  async send(host: Endpoint, message: RemoteInput) {
    const s = this.sessions.get(message?.sessionId);
    if (!s && message?.type === 'dispose') return;
    if (!s || host !== s.host || !s.mounted) throw denied();
    if (message.type === 'dispose') {
      validateRemoteInput(message);
      this.close(s);
      return;
    }
    // A message can spend time in an ownership check while the previous context
    // exits. A stale ACK may share a revision number with the new snapshot.
    const receivedBinding = s.binding;
    const receivedAt = this.clock.now();
    const waking = s.waking;
    await this.run(s, 'input', async () => {
      if ((message.type === 'ack' || message.type === 'resync') && receivedBinding !== s.binding)
        return;
      const retired = receivedBinding !== s.binding && !!s.binding;
      validateRemoteInput(message, s.waking || retired ? undefined : s.tree);
      switch (message.type) {
        case 'event': {
          if (!s.interactive || message.sequence <= s.sequence) throw invalid();
          s.sequence = message.sequence;
          if (s.waking || waking || retired) return;
          if (!s.binding) return this.coldInput(s, message, receivedAt);
          if (!s.tree || s.syncing) throw invalid();
          if (message.name === 'input' && typeof message.value === 'string') s.edited = true;
          if (message.name === 'change' || message.name === 'submit') s.edited = false;
          if (!s.release) {
            const binding = s.binding;
            const release = await this.options.activation.acquire(
              s.input.pluginId,
              `onWidgetVisible:${s.input.widgetId}`,
              { kind: 'interaction', owner: s.id, signal: s.lifetime.signal }
            );
            try {
              await this.authorize(s);
              if (s.binding !== binding) {
                if (!s.binding && !s.waking) this.coldInput(s, message, receivedAt);
                return;
              }
              this.deliver(s, message);
            } finally {
              release();
            }
            return;
          }
          break;
        }
        case 'visibility':
          return this.visibility(s, message.visible, message.interactive);
        case 'ack':
          if (!s.binding) return;
          if (s.syncing && !s.unacked.length && !s.metrics.visible) return;
          if (s.unacked[0] !== message.revision) throw invalid();
          s.unacked.shift();
          s.metrics.firstFrameMs ??= Math.round(performance.now() - s.startedAt);
          this.deliver(s, message);
          if (!s.unacked.length && !s.syncing && s.tree?.revision === message.revision)
            this.committed(s);
          return;
        case 'resize': {
          const { width, height, colSpan, rowSpan } = message;
          if (s.pageId) {
            Object.assign(s.input, { width, height });
            this.deliver(s, { ...message, colSpan: 12, rowSpan: 12 });
            return;
          }
          Object.assign(s.input, { width, height, colSpan, rowSpan });
          if (!s.binding) return;
          break;
        }
        case 'resync':
          if (!s.binding) return;
          if (message.revision > (s.tree?.revision ?? 0)) throw invalid();
          s.metrics.resyncs++;
          s.unacked = [];
          s.syncing = true;
          break;
      }
      this.deliver(s, message);
    });
  }

  async frame(worker: Endpoint, frame: RemoteFrame) {
    const s = this.bindings.get(frame?.sessionId);
    if (!s || worker !== s.worker) throw denied();
    if (frame.type !== 'snapshot' && frame.type !== 'patch' && frame.type !== 'error')
      throw invalid();
    await this.run(s, 'frame', async () => {
      if (s.worker !== worker || s.binding !== frame.sessionId) throw denied();
      if (frame.type === 'error') {
        const message = typeof frame.message === 'string' ? frame.message.slice(0, 512) : '';
        this.close(s, 'render', message);
        return;
      }
      const revision = s.tree?.revision ?? 0;
      if (Number.isSafeInteger(frame.revision) && frame.revision <= revision) {
        s.metrics.discarded++;
        throw invalid();
      }
      if (!s.metrics.visible) {
        s.metrics.discarded++;
        // A frame already in transit at hide still consumes one worker credit.
        // Resync once while hidden so the worker can send a fresh snapshot on return.
        if (!s.syncing) {
          s.metrics.resyncs++;
          s.syncing = true;
          s.unacked = [];
          this.deliver(s, { type: 'resync', sessionId: s.id, revision });
        }
        return;
      }
      if (
        frame.type === 'patch' &&
        (s.syncing || !s.tree || frame.baseRevision !== revision || frame.revision !== revision + 1)
      ) {
        s.metrics.discarded++;
        if (!s.syncing) {
          s.metrics.resyncs++;
          s.syncing = true;
          s.unacked = [];
          this.deliver(s, { type: 'resync', sessionId: s.id, revision });
        }
        return;
      }
      if (s.unacked.length >= REMOTE_UI_LIMITS.inFlight) {
        this.close(s, 'backpressure');
        throw new PluginApiError('QUOTA_EXCEEDED', 'REMOTE_IN_FLIGHT');
      }
      try {
        const tree = applyRemoteFrame(s.tree, frame);
        if (
          hasMotionCanvas(tree.root) &&
          (!s.pageId ||
            s.desktop ||
            s.input.knowledgeEditor ||
            s.host !== this.options.host() ||
            !this.options.motionSource?.(this.current(s), s.pageId))
        )
          throw denied();
        if (!s.release) {
          await this.hold(s);
          this.current(s);
          if (s.worker !== worker || s.binding !== frame.sessionId) throw denied();
        }
        if (s.cached) {
          this.clearTimer(s, 'expiry');
          this.cache.delete(s.scope!);
          s.cached = false;
        }
        this.watchCommit(s);
        s.host.send('plugin-host:remote-ui:frame', { ...frame, sessionId: s.id });
        s.metrics.bytes += Buffer.byteLength(JSON.stringify(frame));
        if (frame.type === 'snapshot') s.metrics.snapshots++;
        else s.metrics.patches++;
        s.tree = tree;
        s.unacked.push(tree.revision);
        s.syncing = false;
      } catch (error) {
        if (s.binding === frame.sessionId) this.close(s, 'frame');
        throw error;
      }
    });
  }

  async motionProject(
    host: Endpoint,
    sessionId: string,
    nodeId: number,
    request: MotionProjectRequest
  ) {
    const s = this.sessions.get(sessionId);
    if (
      !s?.pageId ||
      !s.mounted ||
      s.syncing ||
      s.host !== host ||
      host !== this.options.host() ||
      !s.binding ||
      !s.worker ||
      !s.tree ||
      !Number.isSafeInteger(nodeId) ||
      !this.options.motionAccess ||
      !request
    )
      throw denied();
    const binding = s.binding;
    const worker = s.worker;
    const pageId = s.pageId;
    const record = await this.authorize(s);
    const source = this.options.motionSource?.(record, pageId);
    if (s.syncing || !s.tree || s.binding !== binding || s.worker !== worker) throw denied();
    const node = enabledNode(s.tree.root, nodeId);
    if (
      !source ||
      source.pluginId !== s.input.pluginId ||
      !source.editable ||
      source.editorPageId !== pageId ||
      !node ||
      node.tag !== 'gt-motion-canvas'
    )
      throw denied();
    if (request.action === 'sample') {
      const samples = node.props?.samples;
      if (
        !Array.isArray(samples) ||
        !samples.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            !Array.isArray(item) &&
            item.id === request.id &&
            item.type === request.type
        )
      )
        throw denied();
    }
    const active = () => {
      try {
        return (
          !s.lifetime.signal.aborted &&
          s.host === this.options.host() &&
          s.metrics.visible &&
          !s.syncing &&
          s.binding === binding &&
          s.worker === worker &&
          s.mounted &&
          !!s.tree &&
          enabledNode(s.tree.root, nodeId)?.tag === 'gt-motion-canvas' &&
          this.options.motionSource?.(this.current(s), pageId)?.id === source.id
        );
      } catch {
        return false;
      }
    };
    if (
      !active() ||
      ((request.action === 'export' || request.action === 'save') && !s.interactive)
    )
      throw denied();
    return this.options.motionAccess(s.hostId, source, request, active);
  }

  async readAsset(host: Endpoint, sessionId: string, asset: string) {
    const s = this.sessions.get(sessionId);
    if (!s || s.host !== host || !s.mounted) throw denied();
    return this.run(s, 'asset', async (record) => {
      const tree = s.tree ?? (s.cached ? this.cache.get(s.scope!)?.tree : undefined);
      if (typeof asset !== 'string' || !tree || !references(tree.root, asset)) throw denied();
      const result = await readRemoteAsset(record, asset);
      await this.authorize(s);
      this.current(s);
      return result;
    });
  }

  async componentAction(host: Endpoint, sessionId: string, id: number, action: RemoteComponentAction) {
    const s = this.sessions.get(sessionId);
    if (!s || s.host !== host || !s.mounted || !Number.isSafeInteger(id) ||
        (action !== 'open-link' && action !== 'pick-files')) throw denied();
    const binding = s.binding;
    const authorize = async () => {
      const record = await this.authorize(s);
      if (!binding || s.binding !== binding || s.syncing || !s.tree || !s.interactive || !s.metrics.visible)
        throw denied();
      const node = enabledNode(s.tree.root, id);
      const permissions = action === 'open-link' ? ['navigation.open'] as const : ['system.dialog', 'files.read'] as const;
      if (!node || !permissions.every((permission) =>
        record.manifest.permissions.includes(permission) && record.approvedPermissions.includes(permission)))
        throw denied();
      if (action === 'open-link' ? node.tag !== 'gt-link' :
        node.tag !== 'gt-file-input' || node.events?.['gt-change'] === undefined) throw denied();
      return node;
    };
    const node = await authorize();
    if (action === 'open-link') {
      const url = node.props?.href;
      if (!isRemoteExternalUrl(url) || !this.options.openLink) throw denied();
      await this.options.openLink(new URL(url).href);
      return;
    }
    const pluginId = s.input.pluginId;
    if (!this.options.pickFiles || this.fileDialogs.has(pluginId)) throw denied();
    this.fileDialogs.add(pluginId);
    try {
      const eventBinding = node.events?.['gt-change'];
      const files = await this.options.pickFiles(pluginId, s.hostId, {
        accept: String(node.props?.accept ?? ''),
        multiple: node.props?.multiple === true || node.props?.multiple === 'true' || node.props?.multiple === '',
      }, async () => {
        const current = await authorize();
        if (eventBinding !== current.events?.['gt-change']) throw denied();
      });
      return { files };
    } finally {
      this.fileDialogs.delete(pluginId);
    }
  }

  private close(s: Session, reason?: string, detail?: string) {
    if (!this.sessions.delete(s.id)) return;
    const sessionId = s.id;
    s.lifetime.abort();
    this.queue.cancel(sessionId);
    this.clearTimer(s, 'grace');
    this.clearTimer(s, 'expiry');
    this.clearTimer(s, 'wakeTimer');
    s.intent = undefined;
    if (s.scope && s.cached) {
      if (reason && reason !== 'replaced') this.cache.delete(s.scope);
      else this.cache.visible(s.scope, false);
    }
    this.detach(s);
    try {
      if (reason && s.mounted && !s.host.isDestroyed())
        s.host.send('plugin-host:remote-ui:frame', {
          type: 'error',
          sessionId,
          message: detail || 'REMOTE_SESSION_CLOSED: ' + reason,
        });
    } catch {
      /* Host navigation or shutdown. */
    }
    this.audit(s, reason ?? 'dispose', reason ? 'denied' : 'allowed');
    try {
      if (s.input.knowledgeEditor)
        this.options.onClosed?.(sessionId, reason, s.input.knowledgeEditor);
      else this.options.onClosed?.(sessionId, reason);
    } catch {
      /* Session cleanup observers must not change the close result. */
    }
  }

  revalidate() {
    for (const s of this.sessions.values()) {
      try {
        this.current(s);
      } catch {
        this.close(s, 'registration');
      }
    }
  }

  clearPlugin(pluginId: string) {
    this.cache.clear(pluginId);
    for (const s of this.sessions.values())
      if (s.input.pluginId === pluginId) this.close(s, 'plugin');
  }
  /** Keep only the shell identity. A failed execution never supplies a fresh frame or event target. */
  interruptRuntime(runtimeId: number) {
    for (const s of this.sessions.values()) {
      if (s.worker?.id !== runtimeId || !s.mounted) continue;
      if (s.edited || s.waking) {
        this.close(s, 'interrupted');
        continue;
      }
      this.clearTimer(s, 'grace');
      this.clearTimer(s, 'expiry');
      this.detach(s);
      if (s.cached && s.scope) this.cache.delete(s.scope);
      s.cached = false;
      s.intent = undefined;
      s.confirm = false;
      s.interrupted = true;
      s.waking = true;
      this.notify(s, 'detached');
      if (s.metrics.visible) {
        this.notify(s, 'waking');
        this.watchWake(s);
      }
    }
  }
  recoverPlugin(pluginId: string) {
    for (const s of this.sessions.values()) {
      if (!s.interrupted || s.input.pluginId !== pluginId) continue;
      s.interrupted = false;
      this.clearTimer(s, 'wakeTimer');
      s.waking = false;
      if (s.metrics.visible) this.restore(s, 'visible');
    }
  }
  clearRuntime(runtimeId: number) {
    for (const s of this.sessions.values())
      if (s.worker?.id === runtimeId || s.hostId === runtimeId) this.close(s, 'runtime');
  }
  closeAll(reason: string) {
    this.cache.clear();
    for (const s of this.sessions.values()) {
      // Rebinding the main window does not change the owner of desktop WebContents.
      if (reason === 'window' && s.desktop) continue;
      this.close(s, reason);
    }
  }
  dispose() {
    this.stopped = true;
    this.closeAll('shutdown');
  }
}
