import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import {
  isPluginEventName,
  PLUGIN_EVENT_COMMAND_PERMISSIONS,
  PLUGIN_EVENT_PERMISSIONS,
  validateEventContributions,
  type PluginEventContribution,
  type PluginEventEnvelope,
  type PluginEventName,
} from '@guyantools/plugin-sdk';
import { isDomainIdentifier } from './domain_events';
import { PluginApiError } from './plugin_api_error';

const MAX_SUBSCRIPTIONS = 64;
const MAX_PENDING = 16;
const MAX_DELIVERIES_PER_SECOND = 120;
const MAX_RECENT_KEYS = 1024;

interface EventPlugin {
  enabled: boolean;
  approvedPermissions: readonly string[];
  manifest: {
    id?: string;
    permissions: readonly string[];
    contributes: {
      commands?: readonly { id: string }[];
      events?: readonly PluginEventContribution[];
    };
  };
}

export interface PluginEventBusOptions {
  getPlugin: (pluginId: string) => EventPlugin | undefined;
  getWorkspaceKey: () => string;
  send: (runtimeId: number, event: PluginEventEnvelope) => unknown;
  invoke: (pluginId: string, commandId: string, event: PluginEventEnvelope) => unknown;
  onPublished?: (event:PluginEventEnvelope) => void;
  onError?: (pluginId: string, event: PluginEventName, commandId?: string) => void;
}

/** Host-supplied scope and opaque identifiers, never taken from the domain payload. */
export interface PluginEventPublishOptions {
  pluginId?: string;
  workspaceKey?: string;
  id?: string;
  correlationId?: string;
}

type Target = {
  pluginId: string;
  name: PluginEventName;
  queue: PluginEventEnvelope[];
  running: boolean;
} & ({ runtimeId: number; workspaceKey?: string } | { commandId: string });

function scope(name: PluginEventName) {
  if (name.startsWith('app.') || name === 'theme.changed' || name === 'network.changed')
    return 'app';
  if (
    name === 'workspace.changed' ||
    name.startsWith('ssh.') ||
    name.startsWith('ftp.') ||
    name.startsWith('knowledge.') ||
    name.startsWith('todo.')
  )
    return 'workspace';
  // Fail closed for new domains until an explicit broader scope is reviewed.
  return 'owner';
}

function field(source: unknown, key: string): unknown {
  if (!source || typeof source !== 'object') return undefined;
  return Object.getOwnPropertyDescriptor(source, key)?.value;
}

/** Build a fresh, flat metadata object. Never read accessors or copy the source object. */
function project(name: PluginEventName, source: unknown) {
  const data: Record<string, string | number | boolean> = {};
  if (name === 'theme.changed') {
    const mode = field(source, 'mode');
    if (mode === 'light' || mode === 'dark') data.mode = mode;
  } else if (name === 'network.changed') {
    const online = field(source, 'online');
    if (typeof online === 'boolean') data.online = online;
  } else if (name === 'settings.changed') {
    const key = field(source, 'key');
    const scope = field(source, 'scope');
    const kind = field(scope, 'kind') ?? scope;
    const instanceId = field(scope, 'instanceId') ?? field(source, 'instanceId');
    if (isDomainIdentifier(key)) data.key = key;
    if (kind === 'global' || kind === 'workspace' || kind === 'widget') data.scope = kind;
    if (isDomainIdentifier(instanceId)) data.instanceId = instanceId;
  } else if (name === 'desktop.instance') {
    const kind = field(source, 'kind');
    const widgetId = field(source, 'widgetId');
    const instanceId = field(source, 'instanceId');
    if (
      isDomainIdentifier(widgetId) &&
      isDomainIdentifier(instanceId) &&
      (kind === 'created' || kind === 'updated' || kind === 'removed')
    ) {
      Object.assign(data, { widgetId, instanceId, kind });
    }
  } else if (name.startsWith('widget.')) {
    for (const key of ['widgetId', 'instanceId']) {
      const id = field(source, key);
      if (isDomainIdentifier(id)) data[key] = id;
    }
    for (const key of ['colSpan', 'rowSpan']) {
      const span = field(source, key);
      if (typeof span === 'number' && Number.isInteger(span) && span >= 1 && span <= 12)
        data[key] = span;
    }
  } else if (name.startsWith('downloads.')) {
    const downloadId = field(source, 'downloadId');
    if (isDomainIdentifier(downloadId)) data.downloadId = downloadId;
  } else if (name === 'ssh.session.changed') {
    const sessionId = field(source, 'sessionId');
    const status = field(source, 'status');
    if (isDomainIdentifier(sessionId)) data.sessionId = sessionId;
    if (typeof status === 'string' && status.length <= 32) data.status = status;
  } else if (name === 'ssh.output') {
    const sessionId = field(source, 'sessionId');
    const bytes = field(source, 'bytes');
    const bufferGeneration = field(source, 'bufferGeneration');
    if (isDomainIdentifier(sessionId)) data.sessionId = sessionId;
    if (typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0) data.bytes = bytes;
    if (
      typeof bufferGeneration === 'number' &&
      Number.isSafeInteger(bufferGeneration) &&
      bufferGeneration >= 0
    )
      data.bufferGeneration = bufferGeneration;
  } else if (name.startsWith('files.')) {
    const count = field(source, 'count');
    if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) data.count = count;
  }
  return Object.freeze(data);
}

function coalesceKey(event: PluginEventEnvelope) {
  switch (event.name) {
    case 'plugin.stateChanged':
    case 'theme.changed':
    case 'network.changed':
    case 'workspace.changed':
      return event.name;
    case 'settings.changed':
      return JSON.stringify([event.data.scope, event.data.key, event.data.instanceId]);
    case 'widget.resized':
      return JSON.stringify([event.data.widgetId, event.data.instanceId]);
  }
}

function hasGrant(plugin: EventPlugin, grant: string) {
  return plugin.manifest.permissions.includes(grant) && plugin.approvedPermissions.includes(grant);
}

/** Only trusted host adapters publish. IPC supplies authenticated runtime and plugin IDs. */
export class PluginEventBus {
  private readonly targets = new Set<Target>();
  private readonly recent = new Set<string>();
  private readonly rates = new Map<string, { start: number; count: number }>();
  private readonly context = new AsyncLocalStorage<PluginEventEnvelope>();
  private readonly waiters = new Set<() => void>();
  private disposed = false;

  constructor(private readonly options: PluginEventBusOptions) {}

  private activePlugin(pluginId: string) {
    if (this.disposed) return undefined;
    const plugin = this.options.getPlugin(pluginId);
    if (!plugin?.enabled || (plugin.manifest.id !== undefined && plugin.manifest.id !== pluginId))
      return undefined;
    return plugin;
  }

  private authorized(plugin: EventPlugin, target: Target) {
    const grant = PLUGIN_EVENT_PERMISSIONS[target.name];
    if (grant && !hasGrant(plugin, grant) && !(target.name === 'settings.changed' && hasGrant(plugin, 'settings.self'))) return false;
    if ('runtimeId' in target) return true;
    const { events, commands } = plugin.manifest.contributes;
    return (
      PLUGIN_EVENT_COMMAND_PERMISSIONS.every((permission) => hasGrant(plugin, permission)) &&
      commands?.some(({ id }) => id === target.commandId) &&
      events?.some(
        ({ event, commandId }) => event === target.name && commandId === target.commandId
      )
    );
  }

  subscribe(runtimeId: number, pluginId: string, name: PluginEventName): () => void {
    if (!isPluginEventName(name) || !Number.isSafeInteger(runtimeId))
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_EVENT_INVALID');
    const plugin = this.activePlugin(pluginId);
    if (!plugin) throw new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_EVENT_INACTIVE');
    const target: Target = {
      runtimeId,
      pluginId,
      name,
      queue: [],
      running: false,
      workspaceKey:
        scope(name) === 'app' || name === 'workspace.changed'
          ? undefined
          : this.options.getWorkspaceKey(),
    };
    if (scope(name) !== 'app' && name !== 'workspace.changed' && !target.workspaceKey?.trim()) {
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_WORKSPACE_UNAVAILABLE');
    }
    if (!this.authorized(plugin, target))
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_EVENT_DENIED');
    let count = 0;
    for (const current of this.targets) {
      if (!('runtimeId' in current)) continue;
      if (current.runtimeId === runtimeId) {
        if (current.pluginId !== pluginId)
          throw new PluginApiError('OWNER_MISMATCH', 'PLUGIN_EVENT_OWNER_MISMATCH');
        if (current.name === name) return () => this.remove(current);
      }
      if (current.pluginId === pluginId) count++;
    }
    if (count >= MAX_SUBSCRIPTIONS)
      throw new PluginApiError('QUOTA_EXCEEDED', 'PLUGIN_EVENT_SUBSCRIPTION_LIMIT');
    this.targets.add(target);
    return () => this.remove(target);
  }

  unsubscribe(runtimeId: number, name: PluginEventName): void {
    for (const target of this.targets) {
      if ('runtimeId' in target && target.runtimeId === runtimeId && target.name === name)
        this.remove(target);
    }
  }

  registerPlugin(pluginId: string): void {
    const plugin = this.activePlugin(pluginId);
    if (!plugin) return this.clearPlugin(pluginId);
    const { commands, events } = plugin.manifest.contributes;
    const ids = new Set(
      commands?.map(({ id }) => id).filter((id) => id.startsWith(pluginId + '.'))
    );
    validateEventContributions(events, ids, plugin.manifest.permissions);
    const desired = new Set(events);
    for (const target of this.targets) {
      if (target.pluginId !== pluginId || !('commandId' in target)) continue;
      const existing = events?.find(
        (e) => e.event === target.name && e.commandId === target.commandId
      );
      if (existing) desired.delete(existing);
      else this.remove(target);
    }
    for (const { event: name, commandId } of desired) {
      this.targets.add({ pluginId, commandId, name, queue: [], running: false });
    }
  }

  publish(name: PluginEventName, data?: unknown, options: PluginEventPublishOptions = {}): void {
    if (this.disposed || !isPluginEventName(name)) return;
    const parent = this.context.getStore();
    const { pluginId, id = randomUUID() } = options;
    const correlationId = parent?.correlationId ?? options.correlationId ?? id;
    if (!isDomainIdentifier(id) || !isDomainIdentifier(correlationId)) return;
    if (scope(name) === 'owner' && !pluginId) return;
    const scoped = scope(name) !== 'app' || options.workspaceKey !== undefined;
    const current =
      scoped || parent?.workspaceKey !== undefined ? this.options.getWorkspaceKey() : undefined;
    if (scoped && !current?.trim()) return;
    if (options.workspaceKey !== undefined && options.workspaceKey !== current) return;
    if (parent?.workspaceKey !== undefined && parent.workspaceKey !== current) return;
    const workspaceKey = scoped ? current : undefined;

    // Keep both replay protection and A -> B -> A suppression scoped to the source.
    const replay = JSON.stringify([workspaceKey, pluginId, id]);
    const recursive = JSON.stringify([workspaceKey, pluginId, name, correlationId]);
    if (this.recent.has(replay) || this.recent.has(recursive)) return;
    this.recent.add(replay);
    this.recent.add(recursive);
    while (this.recent.size > MAX_RECENT_KEYS)
      this.recent.delete(this.recent.values().next().value!);

    const event = Object.freeze({
      name,
      id,
      timestamp: Date.now(),
      correlationId,
      ...(workspaceKey !== undefined && { workspaceKey }),
      ...(pluginId !== undefined && { pluginId }),
      data: project(name, data),
    }) as PluginEventEnvelope;
    this.options.onPublished?.(event);
    const key = coalesceKey(event);
    for (const target of this.targets) {
      if (target.name !== name || (pluginId !== undefined && pluginId !== target.pluginId))
        continue;
      if (
        'runtimeId' in target &&
        target.workspaceKey !== undefined &&
        target.workspaceKey !== workspaceKey
      )
        continue;
      try {
        const plugin = this.activePlugin(target.pluginId);
        if (!plugin || !this.authorized(plugin, target)) continue;
      } catch {
        this.report(target);
        continue;
      }
      const queue = target.queue;
      const index = key === undefined ? -1 : queue.findIndex((item) => coalesceKey(item) === key);
      if (index >= 0) queue[index] = event;
      else if (queue.length < MAX_PENDING) queue.push(event);
      if (!target.running) {
        target.running = true;
        queueMicrotask(() => void this.drain(target));
      }
    }
  }

  private admit(pluginId: string) {
    const now = performance.now();
    let rate = this.rates.get(pluginId);
    if (!rate || now - rate.start >= 1000) {
      rate = { start: now, count: 0 };
      this.rates.set(pluginId, rate);
    }
    if (rate.count >= MAX_DELIVERIES_PER_SECOND) return false;
    rate.count++;
    return true;
  }

  private async drain(target: Target) {
    const { pluginId } = target;
    while (target.queue.length) {
      const event = target.queue.shift()!;
      try {
        const plugin = this.activePlugin(pluginId);
        if (!plugin || !this.authorized(plugin, target)) continue;
        if (
          event.workspaceKey !== undefined &&
          event.workspaceKey !== this.options.getWorkspaceKey()
        )
          continue;
        if (!this.admit(pluginId)) continue;
        let visible = event;
        if (event.workspaceKey !== undefined && !hasGrant(plugin, 'workspace.read')) {
          const { workspaceKey: _key, ...rest } = event;
          visible = Object.freeze(rest);
        }
        await this.context.run(event, () =>
          'runtimeId' in target
            ? this.options.send(target.runtimeId, visible)
            : this.options.invoke(pluginId, target.commandId, visible)
        );
      } catch {
        this.report(target);
      }
    }
    target.running = false;
    this.notifyIdle();
  }

  private report(target: Target) {
    // Neither diagnostic failures nor raw plugin error strings should reach other listeners.
    try {
      const result = this.options.onError?.(
        target.pluginId,
        target.name,
        'commandId' in target ? target.commandId : undefined
      );
      void Promise.resolve(result).catch((): void => undefined);
    } catch {
      /* Diagnostics are best effort. */
    }
  }

  private remove(target: Target) {
    target.queue.length = 0;
    this.targets.delete(target);
    this.notifyIdle();
  }

  clearRuntime(runtimeId: number): void {
    for (const target of this.targets) {
      if ('runtimeId' in target && target.runtimeId === runtimeId) this.remove(target);
    }
  }

  clearPlugin(pluginId: string): void {
    for (const target of this.targets) {
      if (target.pluginId === pluginId) this.remove(target);
    }
    this.rates.delete(pluginId);
  }

  /** Called after the active workspace changes. Scoped runtimes must subscribe anew. */
  workspaceChanged(): void {
    for (const target of this.targets) {
      if ('runtimeId' in target && target.workspaceKey !== undefined) this.remove(target);
      else if (scope(target.name) !== 'app') target.queue.length = 0;
    }
    this.publish('workspace.changed');
  }

  private notifyIdle() {
    if (!this.waiters.size) return;
    for (const target of this.targets) if (target.running) return;
    for (const finish of this.waiters) finish();
  }

  /** Best effort shutdown barrier. In-flight commands are owned by the command router. */
  flush(timeoutMs = 500): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.waiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, Math.min(5000, Math.max(0, timeoutMs)));
      this.waiters.add(finish);
      this.notifyIdle();
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const target of this.targets) target.queue.length = 0;
    this.targets.clear();
    this.rates.clear();
    this.recent.clear();
    this.context.disable();
    this.notifyIdle();
  }
}
