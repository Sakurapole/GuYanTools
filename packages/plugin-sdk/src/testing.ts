import {
  applyRemoteFrame,
  validateRemoteInput,
  type RemoteFrame,
  type RemoteHostMessage,
  type RemoteTree,
} from './remote_ui.js';
import type {
  PluginRuntimeContext,
  PluginThemeDescriptor,
  PluginStorageOperation,
  PluginSystemResourceUsage,
} from './contracts.js';
import {
  type PluginEventName,
  type PluginEventEnvelope,
  PLUGIN_EVENT_PERMISSIONS,
  isPluginEventName,
} from './events.js';
import { createPluginApi } from './runtime.js';
import {
  isDesktopRequest,
  managesDesktopInstances,
  type PluginDesktopRequest,
} from './desktop_instances.js';

export interface PluginMockCall {
  operation: string;
  durationMs: number;
  outcome: 'ok' | 'denied' | 'unsupported' | 'failed';
}
export interface PluginMockOptions {
  desktop?: (request: PluginDesktopRequest) => unknown | Promise<unknown>;
  pluginId?: string;
  pageId?: string;
  widget?: PluginRuntimeContext['widget'];
  permissions?: readonly string[];
  theme?: PluginThemeDescriptor['mode'];
  workspaceKey?: string;
  locale?: string;
  storage?: Record<string, unknown>;
  onCall?: (call: PluginMockCall) => void;
  resourceUsage?: () => PluginSystemResourceUsage | Promise<PluginSystemResourceUsage>;
}
const grants: Record<string, string> = {
  'remote-ui': 'ui.contribute',
  storage: 'storage.self',
  workspace: 'workspace.read',
  commands: 'commands.execute',
  logger: 'observability.logs',
  network: 'network.fetch',
  process: 'process.execute',
  autohotkey: 'autohotkey.execute',
  downloads: 'downloads.manage',
  secrets: 'secrets.self',
  jobs: 'jobs.manage',
  'ui:get-pages': 'ui.contribute',
  'system:write-clipboard-text': 'system.clipboard',
  'system:get-resource-usage': 'system.metrics.read',
  'desktop:instances': 'ui.contribute',
  'files:read': 'files.read',
  'files:write': 'files.write',
  'settings:get': 'data.settings.read',
  'settings:list': 'data.settings.read',
  'settings:set': 'data.settings.write',
  'settings:reset': 'data.settings.write',
};

/** Offline SDK transport. A fresh instance owns all its listeners, grants and mock storage. */
export function createPluginMock(options: PluginMockOptions = {}) {
  const pluginId = options.pluginId ?? 'example.playground';
  const workspaceKey = options.workspaceKey ?? 'mock';
  const allowed = new Set(options.permissions);
  const storage = new Map(Object.entries(structuredClone(options.storage ?? {})));
  const settings = new Map<string, Map<string, unknown>>();
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const events = new Set<PluginEventName>();
  const handlers = new Map<string, (payload?: unknown) => unknown>();
  const history: PluginMockCall[] = [];
  const sessions = new Map<string, RemoteTree | undefined>();
  function closeSessions() {
    for (const sessionId of sessions.keys())
      publish('remote-ui:message', { type: 'dispose', sessionId });
    sessions.clear();
  }
  let locale = options.locale ?? 'zh';
  let theme = options.theme ?? 'light';
  let widget = options.widget && { ...options.widget };
  let sequence = 0;
  let disposed = false;
  function ensureLive() {
    if (disposed) throw new Error('PLUGIN_MOCK_DISPOSED');
  }
  function publish(channel: string, payload: unknown) {
    for (const fn of listeners.get('plugin-runtime:' + channel) ?? []) fn(structuredClone(payload));
  }
  function record(operation: string, outcome: PluginMockCall['outcome'], started: number) {
    if (disposed) return;
    const call = { operation, outcome, durationMs: Math.max(0, performance.now() - started) };
    if (history.length >= 100) history.shift();
    history.push(call);
    options.onCall?.({ ...call });
  }
  function emit<N extends PluginEventName>(name: N, data: PluginEventEnvelope<N>['data']): boolean {
    ensureLive();
    if (!isPluginEventName(name)) throw new Error('PLUGIN_EVENT_INVALID');
    const started = performance.now();
    const grant = PLUGIN_EVENT_PERMISSIONS[name];
    if (
      grant &&
      !allowed.has(grant) &&
      !(name === 'settings.changed' && allowed.has('settings.self'))
    ) {
      record('events.emit.' + name, 'denied', started);
      return false;
    }
    if (!events.has(name)) return false;
    publish('events:delivery', {
      name,
      id: 'mock-' + ++sequence,
      timestamp: Date.now(),
      pluginId,
      workspaceKey,
      data,
    });
    record('events.emit.' + name, 'ok', started);
    return true;
  }
  async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    ensureLive();
    const op = channel.slice('plugin-runtime:'.length);
    const [domain] = op.split(':');
    const key = String(args[0]);
    const started = performance.now();
    let outcome: PluginMockCall['outcome'] = 'ok';
    try {
      const permission =
        domain === 'settings' && allowed.has('settings.self')
          ? 'settings.self'
          : (grants[op] ?? grants[domain]);
      if (
        (permission && !allowed.has(permission)) ||
        (op === 'autohotkey:pick-interpreter' && !allowed.has('system.dialog'))
      ) {
        outcome = 'denied';
        throw new Error('PLUGIN_PERMISSION_DENIED');
      }
      switch (op) {
        case 'get-context':
          return {
            pluginId,
            pageId: options.pageId ?? 'main',
            runtime: 'hybrid',
            trustLevel: 'sandboxed',
            permissions: [...allowed],
            widget: widget && { ...widget },
          } satisfies PluginRuntimeContext;
        case 'i18n:locale':
          return locale;
        case 'desktop:instances': {
          const request = args[0];
          if (!isDesktopRequest(request)) throw new Error('DESKTOP_INPUT_INVALID');
          if (managesDesktopInstances(request) && !allowed.has('desktop.instances.manage'))
            throw new Error('PLUGIN_PERMISSION_DENIED');
          if (options.desktop) return options.desktop(request);
          if (request.op === 'list') return [];
          throw new Error('DESKTOP_INSTANCE_UNAVAILABLE');
        }
        case 'widgets:refresh':
          return;
        case 'workspace:get-current':
          return { workspaceKey, name: 'Mock workspace' };
        case 'ui:get-theme':
          return { mode: theme, tokensVersion: '1.0.0' };
        case 'ui:get-pages':
          return [];
        case 'system:get-resource-usage':
          return options.resourceUsage
            ? { ...(await options.resourceUsage()) }
            : { sampledAt: Date.now(), cpuPercent: null, memoryPercent: null };
        case 'worker:ready':
        case 'logger:info':
        case 'logger:error':
        case 'system:write-clipboard-text':
        case 'system:show-in-app-notification':
          return;
        case 'events:subscribe':
        case 'events:unsubscribe': {
          if (!isPluginEventName(key)) throw new Error('PLUGIN_EVENT_INVALID');
          if (op === 'events:subscribe') events.add(key);
          else events.delete(key);
          return;
        }
        case 'storage:get':
          return structuredClone(storage.get(key));
        case 'storage:keys':
          return [...storage.keys()].filter((id) => id.startsWith(String(args[0] ?? '')));
        case 'storage:set':
        case 'storage:delete':
        case 'storage:batch': {
          const operations: PluginStorageOperation[] =
            op === 'storage:batch'
              ? structuredClone(args[0] as PluginStorageOperation[])
              : op === 'storage:set'
                ? [{ type: 'set', key, value: structuredClone(args[1]) }]
                : [{ type: 'delete', key }];
          if (
            !Array.isArray(operations) ||
            operations.some((item) => !item.key || !['set', 'delete'].includes(item.type))
          )
            throw new Error('PLUGIN_STORAGE_INVALID');
          for (const item of operations) {
            if (item.type === 'delete') storage.delete(item.key);
            else storage.set(item.key, item.value);
          }
          emit('plugin.stateChanged', {});
          return;
        }
        case 'settings:get':
        case 'settings:set':
        case 'settings:list':
        case 'settings:reset': {
          const scope = args[op === 'settings:list' ? 0 : op === 'settings:set' ? 2 : 1] as
            { kind: 'global' | 'workspace' | 'widget'; instanceId?: string } | undefined;
          const kind = scope?.kind ?? 'global';
          const id =
            kind === 'widget' ? 'widget:' + (scope?.instanceId ?? widget?.instanceId) : kind;
          const values = settings.get(id) ?? new Map<string, unknown>();
          if (op === 'settings:list') return structuredClone(Object.fromEntries(values));
          if (op === 'settings:get') return structuredClone(values.get(key));
          if (op === 'settings:set') values.set(key, structuredClone(args[1]));
          else values.delete(key);
          settings.set(id, values);
          emit('settings.changed', { key, scope: kind, instanceId: scope?.instanceId });
          return;
        }
        case 'remote-ui:frame': {
          const frame = args[0] as RemoteFrame;
          if (!sessions.has(frame.sessionId)) throw new Error('REMOTE_SESSION_DENIED');
          if (frame.type === 'error') {
            sessions.delete(frame.sessionId);
            return;
          }
          sessions.set(frame.sessionId, applyRemoteFrame(sessions.get(frame.sessionId), frame));
          publish('remote-ui:message', {
            type: 'ack',
            sessionId: frame.sessionId,
            revision: frame.revision,
          });
          return;
        }
        case 'commands:register':
          return;
        case 'commands:execute': {
          const handler = handlers.get(key);
          if (!handler) throw new Error('PLUGIN_COMMAND_NOT_FOUND');
          const result = await handler(structuredClone(args[1]));
          ensureLive();
          return { accepted: true, result: structuredClone(result) };
        }
        default:
          outcome = 'unsupported';
          throw new Error('PLUGIN_MOCK_UNSUPPORTED');
      }
    } catch (error) {
      if (outcome === 'ok') outcome = 'failed';
      throw error;
    } finally {
      record(op.replaceAll(':', '.'), outcome, started);
    }
  }
  const api = createPluginApi(invoke, (channel, listener) => {
    ensureLive();
    const bucket = listeners.get(channel) ?? new Set();
    bucket.add(listener);
    listeners.set(channel, bucket);
    return () => {
      bucket.delete(listener);
    };
  });
  api.commands.register = async (id, handler) => {
    await invoke('plugin-runtime:commands:register', id);
    ensureLive();
    if (handler)
      handlers.set(id, (payload) =>
        handler(payload, {
          isCancelled: () => disposed,
          onCancel: () => () => {},
          reportProgress: () => {},
        })
      );
  };
  return {
    api,
    emit,
    dispatchRemote(message: RemoteHostMessage) {
      ensureLive();
      if (!allowed.has('ui.contribute')) throw new Error('PERMISSION_DENIED');
      const { sessionId } = message;
      if (message.type === 'mount') {
        if (message.pluginId !== pluginId || sessions.has(sessionId))
          throw new Error('REMOTE_SESSION_DENIED');
        sessions.set(sessionId, undefined);
      } else {
        if (!sessions.has(sessionId)) throw new Error('REMOTE_SESSION_DENIED');
        validateRemoteInput(message, sessions.get(sessionId));
        if (message.type === 'dispose') sessions.delete(sessionId);
      }
      publish('remote-ui:message', message);
    },
    remoteTree(sessionId: string) {
      return structuredClone(sessions.get(sessionId));
    },
    get calls() {
      return history.map((call) => ({ ...call }));
    },
    clearCalls() {
      history.length = 0;
    },
    setPermission(permission: string, approved: boolean) {
      ensureLive();
      if (approved) allowed.add(permission);
      else {
        allowed.delete(permission);
        if (permission === 'ui.contribute') closeSessions();
      }
    },
    setLocale(value: string) {
      ensureLive();
      locale = value;
      publish('i18n:changed', locale);
    },
    setTheme(mode: PluginThemeDescriptor['mode']) {
      ensureLive();
      theme = mode;
      publish('ui:theme-changed', { mode, tokensVersion: '1.0.0' });
      emit('theme.changed', { mode });
    },
    resize(colSpan: number, rowSpan: number) {
      ensureLive();
      if (!widget || ![colSpan, rowSpan].every((n) => Number.isInteger(n) && n >= 1 && n <= 12))
        throw new Error('PLUGIN_WIDGET_SIZE_INVALID');
      widget = { ...widget, colSpan, rowSpan };
      return emit('widget.resized', widget);
    },
    dispose() {
      closeSessions();
      disposed = true;
      listeners.clear();
      handlers.clear();
      events.clear();
      allowed.clear();
      storage.clear();
      settings.clear();
    },
  };
}
