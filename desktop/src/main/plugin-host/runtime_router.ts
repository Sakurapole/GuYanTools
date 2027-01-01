import { resolveWorkerRuntimeKind } from './worker_runtime_kind';
import { capturePluginConsole } from './runtime_logs';
import {
  ExecutionRegistry,
  logicalStart,
  stale,
  installationKey,
  type RuntimePolicy,
  type ExecutionEndpoint,
} from './execution/registry';
import { prepareWorker } from './execution/admission';
import { requireRestrictedChannel } from './execution/worker_consent';
import { BrokerSlot, type WorkerConnection, type RouteWorker } from './pool/broker';
import { RuntimePool } from './pool/runtime_pool';
import type { PoolContext, PoolLease, PoolFailure } from './pool/types';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, WebContentsView, webContents } from 'electron';
import type { HostOverlayAction, HostOverlayState } from '@/contracts/host_overlay';
import type {
  InstalledPluginRecord,
  PluginDevToolsPoint,
  PluginKnowledgeEditorViewInput,
  PluginRuntimeContext,
  PluginViewportBounds,
  PluginDevSession,
} from '@/contracts/plugin_host';
import { HostServiceRegistry } from './host_services';
import {
  getSandboxedPluginWebPreferences,
  getPluginResourceRoot,
  isAllowedPluginDevUrl,
  securePluginWebContents,
} from './runtime_security';
import { PluginDevSessionManager } from './dev_session';
import type { PluginCommandExecutionContext } from './command_router';
import {
  UtilityWorkerHost,
  sendRuntimeCommand,
  type PendingRuntimeCommand,
} from './utility_worker_host';
import { PluginApiError, normalizePluginError } from './plugin_api_error';
import {
  knowledgeEditorSessions,
  type KnowledgeEditorSessionContext,
  type KnowledgeEditorSessionHandlers,
} from './knowledge_editor_sessions';
import { createKnowledgeEditorSession } from '../knowledge/editor_host';

export interface PluginRuntimeInventoryItem {
  pluginId: string;
  runtimeId: number;
  pageId?: string;
  kind: 'page' | 'widget' | 'worker' | 'utility' | 'pooled';
  pid?: number;
}

type MountedPluginView = {
  mainWindow: BrowserWindow;
  view: WebContentsView;
  pluginId: string;
  pageId: string;
  lastActivityAt: number;
};

type MountedKnowledgeEditorView = MountedPluginView & {
  mountId: string;
  assetId: string;
};

type WorkerPluginView = {
  view: WebContentsView;
  pluginId: string;
  kind: 'browser';
};

type HostOverlayView = {
  mainWindow: BrowserWindow;
  view: WebContentsView;
  state: HostOverlayState | null;
  ready: boolean;
  attached: boolean;
  loading: Promise<void> | null;
  readyPromise: Promise<void>;
  resolveReady: () => void;
  resizeListener: () => void;
};

type PendingWorkerReady = {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

export { resolveWorkerRuntimeKind };

interface PooledBinding {
  endpoint: WorkerConnection;
  lease: PoolLease;
  version: string;
}
interface RuntimeHostPolicy extends RuntimePolicy {
  memoryPressure(): void;
  onLost(pluginId: string): void;
  onRecovered(pluginId: string): void;
  onInterrupted(runtimeId: number): void;
  mayMigrate(pluginId: string): boolean;
  suspendIdle(pluginId: string, current: () => boolean): Promise<boolean>;
}
export class PluginRuntimeRouter {
  private executions?: ExecutionRegistry;
  private policy?: RuntimeHostPolicy;
  private pool?: RuntimePool;
  private readonly pooled = new Map<string, PooledBinding>();
  private readonly endpoints = new Map<number, WorkerConnection>();
  private readonly demand = new Map<
    string,
    { version: string; workspaceEpoch: number; grants: string }
  >();
  private workerDispatch?: RouteWorker;

  configureExecutions(policy: RuntimeHostPolicy) {
    this.policy = policy;
    this.executions = new ExecutionRegistry(policy);
  }
  setWorkerDispatch(dispatch: RouteWorker) {
    this.workerDispatch = dispatch;
  }
  private endpoint(id: number): ExecutionEndpoint | undefined {
    return id >= logicalStart ? this.endpoints.get(id) : (webContents.fromId(id) ?? undefined);
  }
  sendToRuntime(id: number, channel: string, value: unknown) {
    const target = this.endpoint(id);
    if (!target || target.isDestroyed() || !this.getRuntimeContext(id)) return;
    target.send(channel, value);
  }
  broadcastNativeCoreEvent(pluginId: string, channel: string, value: unknown, sequence?: number) {
    const worker = this.getRemoteWorker(pluginId);
    if (worker && !worker.isDestroyed()) {
      worker.send('plugin-runtime:native-core:event', { channel, payload: value, sequence });
    }
  }
  private active(pluginId: string, version: string) {
    const demand = this.demand.get(pluginId),
      record = this.policy?.record(pluginId);
    return !!(
      record &&
      demand &&
      demand.version === version &&
      demand.workspaceEpoch === this.executions?.workspaceEpoch &&
      installationKey(record) === version &&
      demand.grants === JSON.stringify(record.approvedPermissions)
    );
  }
  private getPool() {
    if (this.pool) return this.pool;
    const pool: RuntimePool = new RuntimePool({
      createSlot: async (id, domain, signal) => {
        const slot = new BrokerSlot(
          id,
          this.preloadPath,
          () => void pool.slotFailed(id),
          (key) => {
            const pluginId = this.executions?.get(key)?.pluginId;
            const binding = pluginId ? this.pooled.get(pluginId) : undefined;
            if (pluginId && binding?.endpoint.id === key)
              void pool.workerFailed(pluginId, binding.lease.generation);
          },
          domain.startsWith('L2:')
        );
        return slot.open(signal);
      },
      close: (slot) => (slot as BrokerSlot).close(),
      canSuspend: (context) => this.canYieldWorker(context),
      suspend: ({ pluginId }, current) => this.policy!.suspendIdle(pluginId, current),
      load: (slot) => (slot as BrokerSlot).sample(),
      health: (slot) => (slot as BrokerSlot).live,
      workerHealth: async ({ pluginId }, signal) => {
        const worker = this.pooled.get(pluginId)?.endpoint;
        if (!worker || this.policy?.mayMigrate(pluginId)) return 'idle';
        return (await worker.probe(signal)) ? 'healthy' : 'blocked';
      },
      onFailure: (event) => this.failed(event),
      canRecover: ({ pluginId, version }) => this.active(pluginId, version),
      recover: async (event, lease, signal) => {
        const record = this.policy?.record(event.pluginId);
        if (!record || !this.active(event.pluginId, event.version)) throw stale();
        const prepared = await prepareWorker(
          record,
          this.policy!.workspaceKey(),
          this.executions!.workspaceEpoch,
          this.devSessions.get(event.pluginId)
        );
        if (event.domain !== prepared.domain) throw stale();
        await this.bindPooled(record, lease, prepared.source, event.version, signal);
        if (event.reason !== 'migration') this.policy!.onRecovered(event.pluginId);
      },
    });
    return (this.pool = pool);
  }
  pooledEndpoints() {
    return this.endpoints.values();
  }
  poolDiagnostics() {
    const snapshot = this.pool?.diagnostics();
    if (!snapshot) return;
    // Match exact install identities in main. The diagnostic contract only needs a public version.
    snapshot.recovery.failures = snapshot.recovery.failures.flatMap((failure) => {
      const record = this.policy?.record(failure.pluginId);
      if (!record || installationKey(record) !== failure.version) return [];
      return [{ ...failure, version: record.manifest.version }];
    });
    return {
      ...snapshot,
      slots: snapshot.slots.map((slot) => ({ ...slot, isolation: slot.isolation ?? 'L1' as const })),
    };
  }
  resetQuarantine(pluginId: string) {
    const record = this.policy?.record(pluginId);
    if (!record || !this.pool) return false;
    const version = installationKey(record);
    if (
      !this.pool
        .diagnostics()
        .recovery.failures.some(
          (row) => row.pluginId === pluginId && row.version === version && row.quarantined
        )
    )
      return false;
    return this.pool.manualRetry(pluginId, version);
  }
  private canYieldWorker({ pluginId, generation }: PoolContext) {
    const binding = this.pooled.get(pluginId);
    return (
      binding?.lease.generation === generation &&
      !binding.endpoint.busy &&
      this.policy?.mayMigrate(pluginId) === true &&
      !Array.from(this.pendingCommands.values()).some((v) => v.pluginId === pluginId)
    );
  }
  async memoryPressure() {
    await this.pool?.rebalance((context) => this.canYieldWorker(context));
    await this.pool?.memoryPressure();
  }
  private failed(event: PoolFailure) {
    const binding = this.pooled.get(event.pluginId);
    if (binding?.lease.generation !== event.generation) return;
    if (event.reason !== 'invalidated' && event.reason !== 'migration')
      this.policy?.onInterrupted(binding.endpoint.id);
    this.unbindPooled(event.pluginId, binding);
    if (event.reason !== 'invalidated' && event.reason !== 'migration')
      this.policy?.onLost(event.pluginId);
  }
  private unbindPooled(pluginId: string, binding: PooledBinding) {
    if (this.pooled.get(pluginId) !== binding) return;
    const endpoint = binding.endpoint;
    this.pooled.delete(pluginId);
    this.endpoints.delete(endpoint.id);
    this.rejectWorkerStartup(endpoint.id, stale());
    this.disposeRuntime(endpoint.id);
    endpoint.close();
  }
  invalidateWorkspace() {
    this.executions?.invalidateWorkspace();
    const active = [...this.demand.keys()];
    this.demand.clear();
    for (const id of active) {
      this.policy?.onLost(id);
      void this.stopWorker(id).catch(() => console.warn('Worker shutdown failed'));
    }
  }
  private async startPooled(
    record: InstalledPluginRecord,
    signal?: AbortSignal,
    priority: 'foreground' | 'background' = 'foreground',
    queueWaitMs?: number
  ) {
    if (!this.executions || !this.policy || !this.workerDispatch) throw stale();
    const { id } = record.manifest;
    const version = installationKey(record);
    const epoch = this.executions.workspaceEpoch;
    const prepared = await prepareWorker(
      record,
      this.policy.workspaceKey(),
      epoch,
      this.devSessions.get(id)
    );
    signal?.throwIfAborted();
    const state = {
      version,
      workspaceEpoch: epoch,
      grants: JSON.stringify(record.approvedPermissions),
    };
    this.demand.set(id, state);
    const isCurrent = () => this.demand.get(id) === state && this.active(id, version);
    try {
      if (!isCurrent()) throw stale();
      const lease = await this.getPool().acquire(id, prepared.domain, {
        version,
        signal,
        priority,
        timeoutMs: queueWaitMs,
        isCurrent,
      });
      try {
        await this.bindPooled(record, lease, prepared.source, version, signal);
      } catch (e) {
        lease.release();
        throw e;
      }
    } catch (e) {
      if (this.demand.get(id) === state) this.demand.delete(id);
      throw e;
    }
  }
  private async bindPooled(
    record: InstalledPluginRecord,
    lease: PoolLease,
    source: string,
    version: string,
    signal?: AbortSignal
  ) {
    const pluginId = record.manifest.id;
    if (signal?.aborted || !this.active(pluginId, version) || this.pooled.has(pluginId))
      throw stale();
    const restricted = record.installSource.workerConsent?.mode === 'restricted';
    if (!!(lease.slot as BrokerSlot).restricted !== restricted) throw stale();
    const context: PluginRuntimeContext = {
      pluginId,
      pageId: '__worker__',
      trustLevel: record.manifest.trustLevel,
      runtime: record.manifest.runtime,
      permissions: record.approvedPermissions.filter((p) =>
        record.manifest.permissions.includes(p) &&
        (!restricted ||
          ['ui.contribute', 'storage.self', 'settings.self', 'commands.execute', 'system.metrics.read', 'desktop.instances.manage'].includes(p))
      ),
    };
    const registry = this.executions!;
    const identity = registry.issue(record, lease.slot.id, context);
    const id = identity.id;
    this.runtimeContextByWebContentsId.set(id, context);
    this.registeredCommandsByRuntimeId.set(id, new Set());
    this.registeredCapabilitiesByRuntimeId.set(id, new Set());
    const onAbort = () => this.rejectWorkerStartup(id, stale());
    signal?.addEventListener('abort', onAbort, { once: true });
    let binding: PooledBinding | undefined;
    try {
      const endpoint = (lease.slot as BrokerSlot).bind(
        identity,
        source,
        async (sender, channel, args) => {
          if (this.endpoints.get(id) !== sender) throw stale();
          registry.validate(identity);
          if (restricted) requireRestrictedChannel(channel, args);
          const result = await this.workerDispatch!(sender, channel, args);
          registry.validate(identity);
          return result;
        },
        (reason) => {
          this.hostServices.logs.append(pluginId, 'worker', 'error', reason);
          if (this.pendingWorkerReady.has(id))
            this.rejectWorkerStartup(id, new PluginApiError('TOOL_FAILED', reason));
          else void this.pool?.workerFailed(pluginId, lease.generation);
        },
        this.hostServices.logs.sink(pluginId, 'worker')
      );
      binding = { lease, endpoint, version };
      this.pooled.set(pluginId, binding);
      this.endpoints.set(id, endpoint);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () =>
            this.rejectWorkerStartup(
              id,
              new PluginApiError('TOOL_FAILED', 'PLUGIN_WORKER_READY_TIMEOUT')
            ),
          10000
        );
        this.pendingWorkerReady.set(id, { resolve, reject, timer });
      });
      registry.validate(identity);
    } catch (e) {
      if (binding) this.unbindPooled(pluginId, binding);
      else this.disposeRuntime(id);
      throw e;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }
  private readonly runtimeContextByWebContentsId = new Map<number, PluginRuntimeContext>();
  private mountedByWindowId = new Map<number, MountedPluginView>();
  private readonly hostOverlayByWindowId = new Map<number, HostOverlayView>();
  private knowledgeMountedByWindowId = new Map<number, Map<string, MountedKnowledgeEditorView>>();
  private activeKnowledgeMountByWindowId = new Map<number, string>();
  private workerViewsByPluginId = new Map<string, WorkerPluginView>();
  private readonly pendingWorkerReady = new Map<number, PendingWorkerReady>();
  private readonly registeredCommandsByRuntimeId = new Map<number, Set<string>>();
  private readonly registeredCapabilitiesByRuntimeId = new Map<number, Set<string>>();
  private readonly pendingCommands = new Map<string, PendingRuntimeCommand>();
  private readonly stoppingUtilities = new Set<number>();
  private readonly utilityWorkers: UtilityWorkerHost;
  private readonly idleCheckTimer: NodeJS.Timeout;

  constructor(
    private readonly hostServices: HostServiceRegistry,
    private readonly preloadPath: string,
    private readonly getUnloadAfterMinutes: () => number,
    private readonly devSessions: PluginDevSessionManager = new PluginDevSessionManager(),
    private readonly onPluginRuntimeDestroyed: (pluginId: string) => void = () => undefined,
    utilityWorkers: UtilityWorkerHost = new UtilityWorkerHost(hostServices),
    private readonly hostPreloadPath = path.join(__dirname, 'preload.js'),
    private readonly onRuntimeDisposed?: (runtimeId: number) => void,
    private readonly onWorkerReload?: (pluginId: string) => void
  ) {
    this.utilityWorkers = utilityWorkers;
    this.utilityWorkers.setOnWorkerExit((pluginId, runtimeId) => {
      if (this.stoppingUtilities.delete(runtimeId)) return;
      this.disposeRuntime(runtimeId);
      this.onPluginRuntimeDestroyed(pluginId);
    });
    this.idleCheckTimer = setInterval(() => {
      if (this.pool && process.getSystemMemoryInfo) {
        const { free, total } = process.getSystemMemoryInfo();
        if (free < Math.min(total * 0.05, 512 * 1024)) this.policy?.memoryPressure();
      }
      void this.cleanupIdleMountedViews().catch((error) => {
        console.error('Plugin idle cleanup failed', error);
      });
    }, 15_000);
    this.idleCheckTimer.unref?.();
  }

  getRuntimeContext(webContentsId: number) {
    const direct = this.runtimeContextByWebContentsId.get(webContentsId);
    if (direct) {
      const entry = this.executions?.get(webContentsId);
      if (entry) {
        try {
          this.executions!.validate(entry);
        } catch {
          return null;
        }
      } else if (this.executions || webContentsId >= logicalStart) return null;
      return direct;
    }
    for (const handle of this.utilityWorkers.list()) {
      if (handle.runtimeId === webContentsId) return handle.context;
    }
    return null;
  }

  /** PIDs can be shared. Consumers should deduplicate them before summing process metrics. */
  listRuntimeInventory(pluginId?: string): PluginRuntimeInventoryItem[] {
    const items: PluginRuntimeInventoryItem[] = [];
    for (const [runtimeId, context] of this.runtimeContextByWebContentsId) {
      if (pluginId !== undefined && context.pluginId !== pluginId) continue;
      const contents = this.endpoint(runtimeId);
      if (!contents || contents.isDestroyed()) continue;
      const { pageId, widget } = context;
      const kind =
        runtimeId >= logicalStart
          ? 'pooled'
          : widget
            ? 'widget'
            : pageId === '__worker__'
              ? 'worker'
              : 'page';
      const item: PluginRuntimeInventoryItem = {
        pluginId: context.pluginId,
        runtimeId,
        pageId,
        kind,
      };
      try {
        const pid = contents.getOSProcessId();
        if (pid > 0) item.pid = pid;
      } catch {
        // Process lookup can race with navigation or renderer shutdown.
      }
      items.push(item);
    }
    for (const handle of this.utilityWorkers.list()) {
      if (pluginId !== undefined && handle.pluginId !== pluginId) continue;
      items.push({
        pluginId: handle.pluginId,
        runtimeId: handle.runtimeId,
        pageId: handle.context.pageId,
        kind: 'utility',
        pid: handle.process.pid,
      });
    }
    return items;
  }

  getRemoteWorker(pluginId: string) {
    const worker =
      this.pooled.get(pluginId)?.endpoint ??
      this.workerViewsByPluginId.get(pluginId)?.view.webContents;
    if (!worker || worker.isDestroyed() || this.pendingWorkerReady.has(worker.id)) return;
    const context = this.getRuntimeContext(worker.id);
    if (
      context?.pluginId === pluginId &&
      context.pageId === '__worker__' &&
      context.permissions.includes('ui.contribute')
    )
      return worker;
  }

  isWorkerLoaded(pluginId: string): boolean {
    const worker =
      this.pooled.get(pluginId)?.endpoint ??
      this.workerViewsByPluginId.get(pluginId)?.view.webContents;
    if (!worker) return this.utilityWorkers.isRunning(pluginId);
    return (
      !worker.isDestroyed() &&
      this.runtimeContextByWebContentsId.has(worker.id) &&
      !this.pendingWorkerReady.has(worker.id)
    );
  }

  hasActivePages(pluginId: string): boolean {
    for (const [runtimeId, context] of this.runtimeContextByWebContentsId) {
      if (context.pluginId !== pluginId || context.pageId === '__worker__') continue;
      const contents = this.endpoint(runtimeId);
      if (contents && !contents.isDestroyed()) return true;
    }
    return false;
  }

  suspendWorker(pluginId: string): Promise<void> {
    return this.stopWorker(pluginId);
  }

  registerWidgetRuntime(runtimeId: number, context: PluginRuntimeContext) {
    if (this.runtimeContextByWebContentsId.has(runtimeId))
      throw new Error('PLUGIN_RUNTIME_DUPLICATE');
    if (this.executions) {
      const record = this.policy?.record(context.pluginId);
      if (!record) throw stale();
      this.executions.issue(record, 'physical', context, runtimeId);
    }
    this.runtimeContextByWebContentsId.set(runtimeId, context);
    this.registeredCommandsByRuntimeId.set(runtimeId, new Set());
    this.registeredCapabilitiesByRuntimeId.set(runtimeId, new Set());
  }

  unregisterWidgetRuntime(runtimeId: number) {
    this.disposeRuntime(runtimeId);
  }

  getUtilityWorkerHost() {
    return this.utilityWorkers;
  }

  async mountUiPage(
    mainWindow: BrowserWindow,
    record: InstalledPluginRecord,
    pageId: string,
    bounds: PluginViewportBounds,
    knowledgeEditor?: { pageId: string; assetId: string; editorId: string; formatId: string }
  ) {
    this.assertLegacyTransport();
    if (!['ui', 'hybrid'].includes(record.manifest.runtime)) {
      throw new Error(`Plugin ${record.manifest.id} does not support UI runtime`);
    }

    await this.unmountUiPage(mainWindow, record.manifest.id);

    const pluginView = new WebContentsView({
      webPreferences: getSandboxedPluginWebPreferences(
        this.preloadPath,
        record.manifest.id,
        pageId
      ),
    });
    securePluginWebContents(
      pluginView.webContents,
      getPluginResourceRoot(record, 'ui'),
      this.devSessions.get(record.manifest.id)
    );

    const context: PluginRuntimeContext = {
      pluginId: record.manifest.id,
      pageId,
      trustLevel: record.manifest.trustLevel,
      runtime: record.manifest.runtime,
      permissions: record.approvedPermissions,
    };

    const runtimeId = pluginView.webContents.id;
    this.runtimeContextByWebContentsId.set(runtimeId, context);
    this.registeredCommandsByRuntimeId.set(runtimeId, new Set());
    this.registeredCapabilitiesByRuntimeId.set(runtimeId, new Set());

    const dispose = () => {
      knowledgeEditorSessions.revoke(runtimeId);
      this.disposeRuntime(runtimeId);
    };
    pluginView.webContents.once('destroyed', dispose);
    try {
      if (knowledgeEditor) {
        const editorContribution = record.manifest.contributes.knowledgeEditors?.find(
          (item) => item.id === knowledgeEditor.editorId
        );
        const editorFormat = editorContribution?.formats.find(
          (item) => item.id === knowledgeEditor.formatId
        );
        const session = await createKnowledgeEditorSession({
          pluginId: record.manifest.id,
          editorId: knowledgeEditor.editorId,
          formatId: knowledgeEditor.formatId,
          format: editorFormat,
          pageId: knowledgeEditor.pageId,
          assetId: knowledgeEditor.assetId,
          readOnly: !record.manifest.contributes.knowledgeEditors
            ?.find((item) => item.id === knowledgeEditor.editorId)
            ?.capabilities.includes('save'),
          capabilities: record.manifest.contributes.knowledgeEditors?.find(
            (item) => item.id === knowledgeEditor.editorId
          )?.capabilities,
        });
        knowledgeEditorSessions.bind(runtimeId, session.context, session.handlers);
      }

      capturePluginConsole(pluginView.webContents, this.hostServices.logs.sink(record.manifest.id, 'page'));

      const entryPath = record.resolvedEntryPaths.ui;
      if (!entryPath) {
        throw new Error(`Plugin ${record.manifest.id} does not declare a UI entry`);
      }

      await pluginView.webContents.loadURL(
        resolvePluginRuntimeUrl(record, this.devSessions.get(record.manifest.id), 'ui')
      );
      pluginView.setBounds(bounds);

      mainWindow.contentView.addChildView(pluginView);
      this.bringHostOverlayToFront(mainWindow);
      this.mountedByWindowId.set(mainWindow.id, {
        mainWindow,
        view: pluginView,
        pluginId: record.manifest.id,
        pageId,
        lastActivityAt: Date.now(),
      });
    } catch (error) {
      dispose();
      if (!pluginView.webContents.isDestroyed()) pluginView.webContents.close();
      throw error;
    }
  }

  async startWorker(
    record: InstalledPluginRecord,
    signal?: AbortSignal,
    priority: 'foreground' | 'background' = 'foreground',
    queueWaitMs?: number
  ) {
    if (!['worker', 'hybrid'].includes(record.manifest.runtime)) return;
    const entryPath = record.resolvedEntryPaths.worker;
    if (!entryPath) throw new Error(`Plugin ${record.manifest.id} does not declare a worker entry`);
    await this.stopWorker(record.manifest.id);

    if (resolveWorkerRuntimeKind(record) === 'pooled')
      return this.startPooled(record, signal, priority, queueWaitMs);
    this.assertLegacyTransport();

    const view = new WebContentsView({
      webPreferences: getSandboxedPluginWebPreferences(
        this.preloadPath,
        record.manifest.id,
        '__worker__'
      ),
    });
    securePluginWebContents(
      view.webContents,
      getPluginResourceRoot(record, 'worker'),
      this.devSessions.get(record.manifest.id)
    );
    capturePluginConsole(view.webContents, this.hostServices.logs.sink(record.manifest.id, 'worker'));
    const context: PluginRuntimeContext = {
      pluginId: record.manifest.id,
      pageId: '__worker__',
      trustLevel: record.manifest.trustLevel,
      runtime: record.manifest.runtime,
      permissions: record.approvedPermissions,
    };
    const runtimeId = view.webContents.id;
    this.runtimeContextByWebContentsId.set(runtimeId, context);
    this.registeredCommandsByRuntimeId.set(runtimeId, new Set());
    this.registeredCapabilitiesByRuntimeId.set(runtimeId, new Set());
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingWorkerReady.delete(runtimeId);
        reject(new PluginApiError('TOOL_FAILED', 'PLUGIN_WORKER_READY_TIMEOUT'));
      }, 10_000);
      this.pendingWorkerReady.set(runtimeId, { resolve, reject, timer });
    });
    this.workerViewsByPluginId.set(record.manifest.id, {
      view,
      pluginId: record.manifest.id,
      kind: 'browser',
    });
    // A renderer crash may leave its WebContents alive. Retire that generation immediately.
    view.webContents.once('render-process-gone', () => {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    });
    view.webContents.once('destroyed', () => {
      const pending = this.pendingWorkerReady.get(runtimeId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingWorkerReady.delete(runtimeId);
        pending.reject(new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE'));
      }
      this.disposeRuntime(runtimeId);
      if (this.workerViewsByPluginId.get(record.manifest.id)?.view === view) {
        this.workerViewsByPluginId.delete(record.manifest.id);
        this.onPluginRuntimeDestroyed(record.manifest.id);
      }
    });
    try {
      await Promise.all([
        view.webContents.loadURL(
          resolvePluginRuntimeUrl(record, this.devSessions.get(record.manifest.id), 'worker')
        ),
        ready,
      ]);
      // A full development reload replaces the worker document but keeps its WebContents ID.
      view.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
        if (
          mainFrame &&
          !inPlace &&
          this.workerViewsByPluginId.get(record.manifest.id)?.view === view
        )
          this.onWorkerReload?.(record.manifest.id);
      });
    } catch (error) {
      await this.stopWorker(record.manifest.id);
      throw error;
    }
  }

  rejectWorkerStartup(runtimeId: number, error: Error) {
    const pending = this.pendingWorkerReady.get(runtimeId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingWorkerReady.delete(runtimeId);
    pending.reject(error);
  }

  markWorkerReady(runtimeId: number) {
    const context = this.getRuntimeContext(runtimeId);
    const pending = this.pendingWorkerReady.get(runtimeId);
    if (!context || context.pageId !== '__worker__' || !pending) {
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_WORKER_READY_INVALID');
    }
    clearTimeout(pending.timer);
    this.pendingWorkerReady.delete(runtimeId);
    pending.resolve();
  }

  async stopWorker(pluginId: string) {
    this.demand.delete(pluginId);
    const pooled = this.pooled.get(pluginId);
    if (pooled) {
      this.unbindPooled(pluginId, pooled);
      pooled.lease.release();
    }
    if (this.pool) await this.pool.invalidate(pluginId);
    const utility = this.utilityWorkers.getHandle(pluginId);
    if (utility) {
      this.stoppingUtilities.add(utility.runtimeId);
      for (const pending of utility.pendingCommands.values()) {
        pending.reject(new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE'));
      }
      this.disposeRuntime(utility.runtimeId);
      await this.utilityWorkers.stop(pluginId);
      this.onPluginRuntimeDestroyed(pluginId);
    }
    const worker = this.workerViewsByPluginId.get(pluginId);
    if (!worker) return;
    this.workerViewsByPluginId.delete(pluginId);
    const pending = this.pendingWorkerReady.get(worker.view.webContents.id);
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingWorkerReady.delete(worker.view.webContents.id);
      pending.reject(new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE'));
    }
    this.disposeRuntime(worker.view.webContents.id);
    if (!worker.view.webContents.isDestroyed()) worker.view.webContents.close();
  }

  async stopAll() {
    clearInterval(this.idleCheckTimer);
    await Promise.all([...this.demand.keys()].map((id) => this.stopWorker(id)));
    await this.pool?.dispose();
    for (const mounted of [...this.mountedByWindowId.values()]) {
      await this.unmountUiPage(mounted.mainWindow, mounted.pluginId);
    }
    for (const overlay of [...this.hostOverlayByWindowId.values()]) {
      this.disposeHostOverlayForWindow(overlay.mainWindow);
    }
    await Promise.all(
      [...this.knowledgeMountedByWindowId.values()].flatMap((views) =>
        [...views.keys()].map((mountId) => this.unmountKnowledgeEditorById(mountId))
      )
    );
    await Promise.all([
      ...[...this.workerViewsByPluginId.keys()].map((pluginId) => this.stopWorker(pluginId)),
      ...this.utilityWorkers.list().map(({ pluginId }) => this.stopWorker(pluginId)),
    ]);
    for (const runtimeId of this.runtimeContextByWebContentsId.keys())
      this.disposeRuntime(runtimeId);
    this.pendingWorkerReady.clear();
    for (const [requestId, pending] of this.pendingCommands) {
      clearTimeout(pending.timer);
      pending.reject(new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE'));
      this.pendingCommands.delete(requestId);
    }
  }

  // Only the pre-cutover transport harness runs without an execution policy.
  // A configured host never falls back to a plugin-specific WebContentsView.
  assertLegacyTransport() {
    if (this.policy)
      throw new PluginApiError(
        'RUNTIME_INCOMPATIBLE',
        'RUNTIME_INCOMPATIBLE: 此版本使用旧的 HTML 运行时，请升级到共享运行时版本。'
      );
  }
  async mountKnowledgeEditor(
    mainWindow: BrowserWindow,
    record: InstalledPluginRecord,
    input: PluginKnowledgeEditorViewInput,
    session: { context: KnowledgeEditorSessionContext; handlers: KnowledgeEditorSessionHandlers }
  ) {
    this.assertLegacyTransport();
    const entryPath = resolvePluginEntryPath(record, 'ui');
    const mountId = crypto.randomUUID();
    const pluginView = new WebContentsView({
      webPreferences: getSandboxedPluginWebPreferences(
        this.preloadPath,
        record.manifest.id,
        input.pageId
      ),
    });
    securePluginWebContents(
      pluginView.webContents,
      getPluginResourceRoot(record, 'ui'),
      this.devSessions.get(record.manifest.id),
      {
        allowExcalidrawLibraryBrowser:
          record.manifest.id === 'guyantools.knowledge-excalidraw' && input.pageId === 'editor',
        excalidrawLibraryEntryPath: entryPath,
        allowDrawioEmbedEditor:
          record.manifest.id === 'guyantools.knowledge-drawio' && input.pageId === 'viewer',
      }
    );
    capturePluginConsole(pluginView.webContents, this.hostServices.logs.sink(record.manifest.id, 'page'));
    const context: PluginRuntimeContext = {
      pluginId: record.manifest.id,
      pageId: input.pageId,
      trustLevel: record.manifest.trustLevel,
      runtime: record.manifest.runtime,
      permissions: record.approvedPermissions,
    };
    const runtimeId = pluginView.webContents.id;
    this.runtimeContextByWebContentsId.set(runtimeId, context);
    this.registeredCommandsByRuntimeId.set(runtimeId, new Set());
    this.registeredCapabilitiesByRuntimeId.set(runtimeId, new Set());
    knowledgeEditorSessions.bind(runtimeId, session.context, session.handlers, (dirty) => {
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.send('plugin-host:knowledge-editor-dirty', { mountId, dirty });
      }
    });

    const mounted: MountedKnowledgeEditorView = {
      mainWindow,
      view: pluginView,
      pluginId: record.manifest.id,
      pageId: input.pageId,
      mountId,
      assetId: input.assetId,
      lastActivityAt: Date.now(),
    };
    let views = this.knowledgeMountedByWindowId.get(mainWindow.id);
    if (!views) {
      views = new Map();
      this.knowledgeMountedByWindowId.set(mainWindow.id, views);
    }
    views.set(mountId, mounted);
    pluginView.webContents.on('destroyed', () => {
      knowledgeEditorSessions.revoke(runtimeId);
      this.disposeRuntime(runtimeId);
      views?.delete(mountId);
      if (views?.size === 0) this.knowledgeMountedByWindowId.delete(mainWindow.id);
    });
    try {
      await pluginView.webContents.loadURL(
        resolvePluginRuntimeUrl(record, this.devSessions.get(record.manifest.id), 'ui', entryPath)
      );
      pluginView.setBounds(input.bounds);
      pluginView.setVisible(false);
      mainWindow.contentView.addChildView(pluginView);
      return { mountId };
    } catch (error) {
      views.delete(mountId);
      this.disposeRuntime(runtimeId);
      knowledgeEditorSessions.revoke(runtimeId);
      if (!pluginView.webContents.isDestroyed()) pluginView.webContents.close();
      throw error;
    }
  }

  async updateKnowledgeEditorView(
    mainWindow: BrowserWindow,
    mountId: string,
    bounds: PluginViewportBounds,
    visible: boolean
  ) {
    const mounted = this.knowledgeMountedByWindowId.get(mainWindow.id)?.get(mountId);
    if (!mounted || mounted.view.webContents.isDestroyed()) {
      throw new PluginApiError('TOOL_UNAVAILABLE', 'KNOWLEDGE_EDITOR_VIEW_NOT_MOUNTED');
    }
    if (
      !Number.isFinite(bounds.x) ||
      !Number.isFinite(bounds.y) ||
      !Number.isFinite(bounds.width) ||
      !Number.isFinite(bounds.height) ||
      bounds.width <= 0 ||
      bounds.height <= 0
    ) {
      throw new PluginApiError('INVALID_INPUT', 'KNOWLEDGE_EDITOR_BOUNDS_INVALID');
    }
    if (visible) {
      const views = this.knowledgeMountedByWindowId.get(mainWindow.id);
      this.activeKnowledgeMountByWindowId.set(mainWindow.id, mountId);
      for (const sibling of views?.values() ?? []) {
        if (sibling.mountId !== mountId) sibling.view.setVisible(false);
      }
      mainWindow.contentView.removeChildView(mounted.view);
      mainWindow.contentView.addChildView(mounted.view);
      this.bringHostOverlayToFront(mainWindow);
    } else if (this.activeKnowledgeMountByWindowId.get(mainWindow.id) === mountId) {
      this.activeKnowledgeMountByWindowId.delete(mainWindow.id);
    }
    mounted.view.setBounds(bounds);
    mounted.view.setVisible(visible);
    mounted.lastActivityAt = Date.now();
  }

  async unmountKnowledgeEditor(mainWindow: BrowserWindow, mountId: string) {
    const mounted = this.knowledgeMountedByWindowId.get(mainWindow.id)?.get(mountId);
    if (!mounted) return;
    await this.disposeKnowledgeView(mounted);
  }

  getKnowledgeEditorDirty(mainWindow: BrowserWindow, mountId: string) {
    const mounted = this.knowledgeMountedByWindowId.get(mainWindow.id)?.get(mountId);
    if (!mounted || mounted.view.webContents.isDestroyed()) {
      throw new PluginApiError('TOOL_UNAVAILABLE', 'KNOWLEDGE_EDITOR_VIEW_NOT_MOUNTED');
    }
    return knowledgeEditorSessions.isDirty(mounted.view.webContents.id);
  }

  private async unmountKnowledgeEditorById(mountId: string) {
    for (const views of this.knowledgeMountedByWindowId.values()) {
      const mounted = views.get(mountId);
      if (mounted) {
        await this.disposeKnowledgeView(mounted);
        return;
      }
    }
  }

  private async disposeKnowledgeView(mounted: MountedKnowledgeEditorView) {
    const views = this.knowledgeMountedByWindowId.get(mounted.mainWindow.id);
    views?.delete(mounted.mountId);
    if (this.activeKnowledgeMountByWindowId?.get(mounted.mainWindow.id) === mounted.mountId) {
      this.activeKnowledgeMountByWindowId?.delete(mounted.mainWindow.id);
    }
    if (views?.size === 0) this.knowledgeMountedByWindowId.delete(mounted.mainWindow.id);
    this.disposeRuntime(mounted.view.webContents.id);
    knowledgeEditorSessions.revoke(mounted.view.webContents.id);
    if (!mounted.view.webContents.isDestroyed()) {
      if (!mounted.mainWindow.isDestroyed()) {
        mounted.mainWindow.contentView.removeChildView(mounted.view);
      }
      mounted.view.webContents.close();
    }
  }

  async unmountKnowledgeEditorsForPlugin(mainWindow: BrowserWindow, pluginId: string) {
    const views = this.knowledgeMountedByWindowId.get(mainWindow.id);
    if (!views) return;
    await Promise.all(
      [...views.values()]
        .filter((mounted) => mounted.pluginId === pluginId)
        .map((mounted) => this.disposeKnowledgeView(mounted))
    );
  }

  async unmountKnowledgeEditorsForWindow(mainWindow: BrowserWindow) {
    const views = this.knowledgeMountedByWindowId.get(mainWindow.id);
    if (!views) return;
    await Promise.all([...views.values()].map((mounted) => this.disposeKnowledgeView(mounted)));
  }

  async connectDevSession(session: PluginDevSession) {
    const previous = this.devSessions.get(session.pluginId);
    const reload =
      this.isWorkerLoaded(session.pluginId) &&
      (!previous || previous.startedAt !== session.startedAt);
    const record = reload ? this.policy?.record(session.pluginId) : undefined;
    this.devSessions.connect(session);
    if (record) {
      try {
        await this.stopWorker(session.pluginId);
        await this.startWorker(record);
      } catch (error) {
        if (previous) {
          this.devSessions.connect(previous);
          await this.startWorker(record).catch((): void => undefined);
        } else {
          this.devSessions.disconnect(session.pluginId);
        }
        throw error;
      }
    }
    return { ...session };
  }
  disconnectDevSession(pluginId: string) {
    this.devSessions.disconnect(pluginId);
  }
  getDevSession(pluginId: string) {
    return this.devSessions.get(pluginId);
  }
  listDevSessions() {
    return this.devSessions.list();
  }
  disconnectAllDevSessions() {
    this.devSessions.disconnectAll();
  }

  registerCommandRuntime(runtimeId: number, commandId: string) {
    const context = this.getRuntimeContext(runtimeId);
    if (!context || !commandId.startsWith(`${context.pluginId}.`)) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_COMMAND_DENIED');
    }
    if (runtimeId < 0) {
      this.utilityWorkers.registerCommand(context.pluginId, commandId);
      return;
    }
    const commands = this.registeredCommandsByRuntimeId.get(runtimeId) ?? new Set<string>();
    commands.add(commandId);
    this.registeredCommandsByRuntimeId.set(runtimeId, commands);
  }

  registerCapabilityRuntime(runtimeId: number, capabilityId: string) {
    const context = this.getRuntimeContext(runtimeId);
    if (!context || runtimeId < 0) {
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_CAPABILITY_RUNTIME_DENIED');
    }
    const ids = this.registeredCapabilitiesByRuntimeId.get(runtimeId) ?? new Set<string>();
    ids.add(capabilityId);
    this.registeredCapabilitiesByRuntimeId.set(runtimeId, ids);
  }

  async invokeCapability(
    pluginId: string,
    capabilityId: string,
    operation: string,
    payload?: unknown
  ) {
    const runtimeId = [...this.runtimeContextByWebContentsId.entries()].find(
      ([id, context]) =>
        context.pluginId === pluginId &&
        this.registeredCapabilitiesByRuntimeId.get(id)?.has(capabilityId)
    )?.[0];
    if (runtimeId === undefined) {
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_CAPABILITY_RUNTIME_UNAVAILABLE');
    }
    const targetContents = this.endpoint(runtimeId);
    if (!targetContents || targetContents.isDestroyed() || !this.getRuntimeContext(runtimeId)) {
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE');
    }
    const requestId = crypto.randomUUID();
    const response = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCommands.delete(requestId);
        reject(new PluginApiError('TOOL_FAILED', `PLUGIN_CAPABILITY_TIMEOUT: ${capabilityId}`));
      }, 10_000);
      this.pendingCommands.set(requestId, { pluginId, runtimeId, resolve, reject, timer });
    });
    targetContents.send('plugin-runtime:capability:invoke', {
      requestId,
      capabilityId,
      operation,
      payload,
    });
    return response;
  }

  hasWorkerCommand(pluginId: string, commandId: string) {
    const worker = this.workerViewsByPluginId.get(pluginId);
    return (
      !!worker &&
      !!this.registeredCommandsByRuntimeId.get(worker.view.webContents.id)?.has(commandId)
    );
  }

  async invokeCommand(
    pluginId: string,
    commandId: string,
    payload?: unknown,
    execution?: PluginCommandExecutionContext
  ) {
    const target = [...this.runtimeContextByWebContentsId.entries()].find(
      ([id, context]) =>
        id >= 0 &&
        context.pluginId === pluginId &&
        this.registeredCommandsByRuntimeId.get(id)?.has(commandId)
    );
    if (!target) {
      if (this.utilityWorkers.hasCommand(pluginId, commandId)) {
        return this.utilityWorkers.invokeCommand(pluginId, commandId, payload, execution);
      }
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE');
    }
    const [runtimeId] = target;
    const targetContents = this.endpoint(runtimeId);
    if (!targetContents || targetContents.isDestroyed() || !this.getRuntimeContext(runtimeId)) {
      this.disposeRuntime(runtimeId);
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE');
    }
    return sendRuntimeCommand(
      this.pendingCommands,
      { pluginId, runtimeId },
      commandId,
      payload,
      execution,
      (type, body) => targetContents.send('plugin-runtime:' + type, body)
    );
  }

  reportCommandProgress(runtimeId: number, requestId: string, update: unknown): void {
    const pending = this.pendingCommands.get(requestId);
    if (!pending || pending.runtimeId !== runtimeId) return;
    pending.reportProgress?.(update);
  }

  resolveCommandResult(
    runtimeId: number,
    result: {
      requestId?: string;
      ok?: boolean;
      result?: unknown;
      error?: unknown;
    }
  ) {
    if (!result?.requestId) return;
    const pending = this.pendingCommands.get(result.requestId);
    if (!pending || pending.runtimeId !== runtimeId) return;
    clearTimeout(pending.timer);
    this.pendingCommands.delete(result.requestId);
    if (result.ok) pending.resolve(result.result);
    else pending.reject(normalizePluginError(result.error));
  }

  broadcastJobEvent(pluginId: string, job: unknown) {
    this.utilityWorkers.broadcast(pluginId, 'plugin-runtime:jobs:event', job);
    const pooled = this.pooled.get(pluginId);
    if (pooled) this.sendToRuntime(pooled.endpoint.id, 'plugin-runtime:jobs:event', job);
  }

  private disposeRuntime(runtimeId: number) {
    this.executions?.retire(runtimeId);
    const removed = this.runtimeContextByWebContentsId.delete(runtimeId);
    if (!removed && runtimeId >= 0) return;
    this.registeredCommandsByRuntimeId.delete(runtimeId);
    this.registeredCapabilitiesByRuntimeId.delete(runtimeId);
    for (const [requestId, pending] of this.pendingCommands) {
      if (pending.runtimeId !== runtimeId) continue;
      clearTimeout(pending.timer);
      this.pendingCommands.delete(requestId);
      pending.reject(new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE'));
    }
    this.onRuntimeDisposed?.(runtimeId);
  }

  broadcastTheme(theme: unknown) {
    for (const [webContentsId, context] of this.runtimeContextByWebContentsId) {
      const target = this.endpoint(webContentsId);
      if (!target || target.isDestroyed()) {
        this.disposeRuntime(webContentsId);
        continue;
      }
      if (this.getRuntimeContext(webContentsId) === context)
        target.send('plugin-runtime:ui:theme-changed', theme);
    }
  }

  private async ensureHostOverlay(mainWindow: BrowserWindow): Promise<HostOverlayView> {
    const existing = this.hostOverlayByWindowId.get(mainWindow.id);
    if (existing) {
      if (existing.loading) await existing.loading;
      return existing;
    }

    const view = new WebContentsView({
      webPreferences: {
        preload: this.hostPreloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false,
      },
    });
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    let resolveReady!: () => void;
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const resizeListener = () => {
      if (mainWindow.isDestroyed()) return;
      const [width, height] = mainWindow.getContentSize();
      view.setBounds({ x: 0, y: 0, width, height });
    };
    const mounted: HostOverlayView = {
      mainWindow,
      view,
      state: null,
      ready: false,
      attached: false,
      loading: null,
      readyPromise,
      resolveReady,
      resizeListener,
    };
    this.hostOverlayByWindowId.set(mainWindow.id, mounted);
    resizeListener();
    mainWindow.on('resize', resizeListener);
    view.webContents.on('did-finish-load', () => {
      const state = this.hostOverlayByWindowId.get(mainWindow.id)?.state;
      if (state) view.webContents.send('host-overlay:state', state);
    });
    view.webContents.on('render-process-gone', () => {
      const current = this.hostOverlayByWindowId.get(mainWindow.id);
      if (!current) return;
      current.ready = false;
      current.state = null;
      this.detachHostOverlay(mainWindow, current);
      current.resolveReady();
      if (!mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('host-overlay:state', null);
      }
      setTimeout(() => {
        if (this.hostOverlayByWindowId.get(mainWindow.id) !== current || current.ready) return;
        this.hostOverlayByWindowId.delete(mainWindow.id);
        this.closeHostOverlayView(current);
      }, 0);
    });

    mounted.loading = (async () => {
      if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
        await view.webContents.loadURL(`${MAIN_WINDOW_VITE_DEV_SERVER_URL}/host_overlay.html`);
      } else {
        await view.webContents.loadFile(
          path.join(__dirname, '../renderer/main_window/host_overlay.html')
        );
      }
    })();

    try {
      await mounted.loading;
      mounted.loading = null;
    } catch (error) {
      mainWindow.removeListener('resize', resizeListener);
      this.hostOverlayByWindowId.delete(mainWindow.id);
      if (mounted.attached && !mainWindow.isDestroyed())
        mainWindow.contentView.removeChildView(view);
      if (!view.webContents.isDestroyed()) view.webContents.close();
      throw error;
    }
    return mounted;
  }

  private bringHostOverlayToFront(
    mainWindow: BrowserWindow,
    mounted = this.hostOverlayByWindowId.get(mainWindow.id)
  ) {
    if (
      !mounted ||
      !mounted.state ||
      mainWindow.isDestroyed() ||
      mounted.view.webContents.isDestroyed()
    ) {
      return;
    }
    if (mounted.attached) mainWindow.contentView.removeChildView(mounted.view);
    mainWindow.contentView.addChildView(mounted.view);
    mounted.attached = true;
  }

  private detachHostOverlay(mainWindow: BrowserWindow, mounted: HostOverlayView) {
    if (!mounted.view.webContents.isDestroyed()) mounted.view.setVisible(false);
    if (mounted.attached && !mainWindow.isDestroyed()) {
      mainWindow.contentView.removeChildView(mounted.view);
    }
    mounted.attached = false;
  }

  private closeHostOverlayView(mounted: HostOverlayView) {
    const { mainWindow, view } = mounted;
    mainWindow.removeListener('resize', mounted.resizeListener);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  disposeHostOverlayForWindow(mainWindow: BrowserWindow) {
    const mounted = this.hostOverlayByWindowId.get(mainWindow.id);
    if (!mounted) return;
    mounted.resolveReady();
    this.detachHostOverlay(mainWindow, mounted);
    this.hostOverlayByWindowId.delete(mainWindow.id);
    this.closeHostOverlayView(mounted);
  }

  async warmHostOverlay(mainWindow: BrowserWindow) {
    if (mainWindow.isDestroyed()) return;
    try {
      const mounted = await this.ensureHostOverlay(mainWindow);
      await mounted.readyPromise;
    } catch (error) {
      console.warn('[plugin-host] Host overlay warmup failed', error);
    }
  }

  async presentHostOverlay(mainWindow: BrowserWindow, state: HostOverlayState) {
    const mounted = await this.ensureHostOverlay(mainWindow);
    mounted.state = state;
    mainWindow.webContents.send('host-overlay:state', state);
    if (mounted.ready) {
      mounted.view.webContents.send('host-overlay:state', state);
      this.bringHostOverlayToFront(mainWindow, mounted);
      mounted.view.setVisible(true);
    }
  }

  async publishHostOverlayState(mainWindow: BrowserWindow, state: HostOverlayState) {
    const mounted = this.hostOverlayByWindowId.get(mainWindow.id);
    if (!mounted || !mounted.state) return;
    mounted.state = state;
    if (mounted.ready && !mounted.view.webContents.isDestroyed()) {
      mounted.view.webContents.send('host-overlay:state', state);
    }
  }

  isTaskManager(mainWindow: BrowserWindow, senderId: number) {
    const overlay = this.hostOverlayByWindowId.get(mainWindow.id);
    return (
      !!overlay?.attached &&
      overlay.ready &&
      overlay.state?.kind === 'task-manager' &&
      !overlay.view.webContents.isDestroyed() &&
      overlay.view.webContents.id === senderId
    );
  }

  async hostOverlayReady(mainWindow: BrowserWindow, senderId: number) {
    const mounted = this.hostOverlayByWindowId.get(mainWindow.id);
    if (!mounted || mounted.view.webContents.id !== senderId) {
      throw new PluginApiError('PERMISSION_DENIED', 'HOST_OVERLAY_ONLY');
    }
    mounted.ready = true;
    mounted.resolveReady();
    if (mounted.state) {
      mounted.view.webContents.send('host-overlay:state', mounted.state);
      this.bringHostOverlayToFront(mainWindow, mounted);
      mounted.view.setVisible(true);
    } else {
      this.detachHostOverlay(mainWindow, mounted);
    }
    return mounted.state;
  }

  finishHostOverlay(mainWindow: BrowserWindow, senderId?: number) {
    const mounted = this.hostOverlayByWindowId.get(mainWindow.id);
    if (
      !mounted ||
      (senderId !== undefined &&
        senderId !== mounted.view.webContents.id &&
        senderId !== mainWindow.webContents.id)
    ) {
      return;
    }
    mounted.state = null;
    this.detachHostOverlay(mainWindow, mounted);
    if (mounted.ready && !mounted.view.webContents.isDestroyed()) {
      mounted.view.webContents.send('host-overlay:state', null);
    }
    if (!mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('host-overlay:state', null);
      mainWindow.focus();
      mainWindow.webContents.focus();
    }
  }

  dispatchHostOverlayAction(
    mainWindow: BrowserWindow,
    senderId: number,
    action: HostOverlayAction
  ) {
    const mounted = this.hostOverlayByWindowId.get(mainWindow.id);
    if (!mounted || mounted.view.webContents.id !== senderId || !mounted.state) {
      throw new PluginApiError('PERMISSION_DENIED', 'HOST_OVERLAY_ONLY');
    }
    mainWindow.webContents.send('host-overlay:action', action);
  }

  async updateMountedBounds(mainWindow: BrowserWindow, bounds: PluginViewportBounds) {
    const mounted = this.mountedByWindowId.get(mainWindow.id);
    if (!mounted) {
      return;
    }

    mounted.view.setBounds(bounds);
    mounted.lastActivityAt = Date.now();
  }

  openPageDevTools(
    mainWindow: BrowserWindow,
    pluginId: string,
    pageId: string,
    point?: PluginDevToolsPoint
  ) {
    const mounted = this.mountedByWindowId.get(mainWindow.id);
    if (
      mounted?.pluginId === pluginId &&
      mounted.pageId === pageId &&
      !mounted.view.webContents.isDestroyed()
    ) {
      mounted.view.webContents.openDevTools({ mode: 'detach' });
      return;
    }

    const contents = mainWindow.webContents;
    contents.openDevTools({ mode: 'detach' });
    if (point) {
      const zoom = contents.getZoomFactor();
      contents.inspectElement(Math.round(point.x * zoom), Math.round(point.y * zoom));
    }
  }

  async unmountUiPage(window: BrowserWindow | number, pluginId?: string) {
    const windowId = typeof window === 'number' ? window : window.id;
    const mounted = this.mountedByWindowId.get(windowId);
    if (!mounted) {
      return;
    }

    if (pluginId && mounted.pluginId !== pluginId) {
      return;
    }

    this.mountedByWindowId.delete(windowId);
    this.disposeRuntime(mounted.view.webContents.id);
    if (mounted.view.webContents.isDestroyed()) return;
    // A WebContentsView may outlive its BrowserWindow during shutdown.
    if (!mounted.mainWindow.isDestroyed()) mounted.mainWindow.contentView.removeChildView(mounted.view);
    knowledgeEditorSessions.revoke(mounted.view.webContents.id);
    mounted.view.webContents.close();
  }

  private async cleanupIdleMountedViews() {
    const unloadAfterMinutes = this.getUnloadAfterMinutes();
    if (unloadAfterMinutes <= 0) {
      return;
    }

    const idleMs = unloadAfterMinutes * 60 * 1000;
    const now = Date.now();

    for (const mounted of this.mountedByWindowId.values()) {
      if (mounted.mainWindow.isDestroyed()) {
        await this.unmountUiPage(mounted.mainWindow, mounted.pluginId);
        continue;
      }

      if (now - mounted.lastActivityAt < idleMs) {
        continue;
      }

      await this.unmountUiPage(mounted.mainWindow, mounted.pluginId);
    }

    for (const worker of this.workerViewsByPluginId.values()) {
      if (!worker.view.webContents.isDestroyed()) continue;
      await this.stopWorker(worker.pluginId);
    }
  }
}

export function resolvePluginRuntimeUrl(
  record: InstalledPluginRecord,
  session: PluginDevSession | null,
  kind: 'ui' | 'worker',
  resolvedEntryPath = resolvePluginEntryPath(record, kind)
): string {
  const devUrl = kind === 'ui' ? session?.uiUrl : session?.workerUrl;
  if (devUrl && isAllowedPluginDevUrl(devUrl, session)) return devUrl;
  return pathToFileURL(resolvedEntryPath).toString();
}

export function resolvePluginEntryPath(
  record: InstalledPluginRecord,
  kind: 'ui' | 'worker'
): string {
  const filePath = kind === 'ui' ? record.resolvedEntryPaths.ui : record.resolvedEntryPaths.worker;
  if (!filePath) throw new Error(`Plugin ${record.manifest.id} does not declare a ${kind} entry`);
  return filePath;
}
