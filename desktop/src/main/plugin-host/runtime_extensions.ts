import type {
  InstalledPluginRecord,
  PluginPermission,
  PluginRuntimeContext,
} from '@/contracts/plugin_host';
import {
  isDesktopRequest,
  managesDesktopInstances,
  type PluginDesktopRequest,
  type PluginEventEnvelope,
  type PluginEventName,
  type PluginSettingScope,
  type PluginStorageOperation,
} from '@guyantools/plugin-sdk';
import type { HostServiceRegistry } from './host_services';
import { PluginApiError } from './plugin_api_error';
import { PluginEventBus } from './event_bus';
import { onPluginDomainEvent } from './domain_events';
import { knowledgeEditorSessions } from './knowledge_editor_sessions';

export const runtimeExtensionChannels = [
  'plugin-runtime:files:watch',
  'plugin-runtime:files:unwatch',
  'plugin-runtime:system:request-clipboard-text',
  'plugin-runtime:system:get-resource-usage',
  'plugin-runtime:system:write-clipboard-text',
  'plugin-runtime:data:get-capabilities',
  'plugin-runtime:data:list-users',
  'plugin-runtime:data:list-projects',
  'plugin-runtime:i18n:locale',
  'plugin-runtime:widgets:refresh',
  'plugin-runtime:desktop:instances',
  'plugin-runtime:events:subscribe',
  'plugin-runtime:events:unsubscribe',
  'plugin-runtime:settings:get',
  'plugin-runtime:settings:list',
  'plugin-runtime:settings:set',
  'plugin-runtime:settings:reset',
  'plugin-runtime:storage:delete',
  'plugin-runtime:storage:keys',
  'plugin-runtime:storage:batch',
  'plugin-runtime:browser:request-share',
  'plugin-runtime:browser:handoff-transition',
  'plugin-runtime:browser:handoff-get',
  'plugin-runtime:knowledge:list-libraries',
  'plugin-runtime:knowledge:list-spaces',
  'plugin-runtime:knowledge:list-nodes',
  'plugin-runtime:knowledge:search',
  'plugin-runtime:knowledge:read-page',
  'plugin-runtime:knowledge:create-page',
  'plugin-runtime:knowledge:update-page',
  'plugin-runtime:knowledge:delete-page',
  'plugin-runtime:knowledge:delete-node',
  'plugin-runtime:todo:list-lists',
  'plugin-runtime:todo:search',
  'plugin-runtime:todo:read',
  'plugin-runtime:todo:create',
  'plugin-runtime:todo:update',
  'plugin-runtime:todo:complete',
  'plugin-runtime:todo:delete',
  'plugin-runtime:knowledge-editor:scoped:get-context',
  'plugin-runtime:knowledge-editor:scoped:get-asset-metadata',
  'plugin-runtime:knowledge-editor:scoped:read-working-asset',
  'plugin-runtime:knowledge-editor:scoped:save-working-asset',
  'plugin-runtime:knowledge-editor:scoped:save-derived-content',
  'plugin-runtime:knowledge-editor:scoped:export-file',
  'plugin-runtime:knowledge-editor:scoped:set-dirty',
  'plugin-runtime:knowledge-editor:scoped:set-ready',
  'plugin-runtime:knowledge-editor:scoped:get-state',
  'plugin-runtime:knowledge-editor:scoped:request-close',
  'plugin-runtime:knowledge-editor:scoped:force-close',
  'plugin-runtime:ssh:profiles:list',
  'plugin-runtime:ssh:sessions:list',
  'plugin-runtime:ssh:sessions:connect',
  'plugin-runtime:ssh:sessions:disconnect',
  'plugin-runtime:ssh:sessions:buffer',
  'plugin-runtime:ssh:sessions:write',
  'plugin-runtime:ssh:sessions:resize',
] as const;

type Options = {
  services: HostServiceRegistry;
  record: (id: string) => InstalledPluginRecord | undefined;
  send: (runtimeId: number, event: PluginEventEnvelope) => void;
  locale: () => string;
  confirmClipboard: (displayName: string) => Promise<boolean>;
  readClipboard: () => Promise<string>;
  writeClipboard: (text: string) => void;
  runtimeActive: (runtimeId: number, pluginId: string) => boolean;
  refresh: (target: { pluginId: string; widgetId: string; instanceId: string }) => void;
  desktop?: (pluginId: string, request: PluginDesktopRequest) => Promise<unknown>;
  refreshDesktop?: (pluginId: string, widgetId: string, instanceId?: string) => Promise<void>;
  workspaceChanged: () => void;
  onPublished: (event: PluginEventEnvelope) => void;
  settingChanged: (pluginId: string) => void;
  log: (pluginId: string, operation: string) => void;
  browserRequestShare?: (pluginId: string, input: unknown) => Promise<unknown>;
  browserHandoffTransition?: (pluginId: string, id: string, status: string, result?: unknown) => Promise<unknown>;
  browserHandoffGet?: (pluginId: string, id: string) => unknown;
};

/** Main-process ownership of subscriptions shared by UI, sandbox and utility workers. */
export class PluginRuntimeExtensions {
  private workspaceKey = '';
  private stop?: () => void;
  private readonly subscriptions = new Map<
    number,
    { pluginId: string; names: Set<PluginEventName> }
  >();
  readonly events: PluginEventBus;

  constructor(private readonly options: Options) {
    this.events = new PluginEventBus({
      getPlugin: options.record,
      getWorkspaceKey: () => this.workspaceKey,
      send: options.send,
      onPublished: options.onPublished,
      invoke: (owner, id, payload) =>
        options.services.commandRouter.execute(owner, id, payload, { source: 'event' }),
      onError: (owner, name) => options.log(owner, name),
    });
  }

  get currentWorkspace() {
    return this.workspaceKey;
  }

  async initialize() {
    if (this.stop) return;
    this.workspaceKey = (await this.options.services.workspace.getCurrentWorkspace()).workspaceKey;
    this.stop = onPluginDomainEvent(({ name, data, pluginId, workspaceKey }) => {
      if (name === 'workspace.changed' && workspaceKey && workspaceKey !== this.workspaceKey) {
        this.options.services.files.stopWatching();
        this.options.workspaceChanged();
        this.workspaceKey = workspaceKey;
        this.events.workspaceChanged();
        // Drop the old queue, re-authorize each live listener against the new profile.
        for (const [runtimeId, subscription] of this.subscriptions) {
          for (const topic of subscription.names) {
            try {
              this.events.subscribe(runtimeId, subscription.pluginId, topic);
            } catch {
              subscription.names.delete(topic);
            }
          }
        }
      }
      this.events.publish(name, data, { pluginId, workspaceKey });
    });
  }

  clearRuntime(runtimeId: number) {
    this.options.services.files.stopWatching({ runtimeId });
    this.subscriptions.delete(runtimeId);
    this.events.clearRuntime(runtimeId);
  }

  clearPlugin(pluginId: string) {
    for (const [id, sub] of this.subscriptions)
      if (sub.pluginId === pluginId) this.subscriptions.delete(id);
    this.options.services.files?.stopWatching({ pluginId });
    this.options.services.knowledge?.clearPlugin(pluginId);
    this.options.services.todo?.clearPlugin(pluginId);
    void this.options.services.ssh?.clearPlugin(pluginId);
    this.events.clearPlugin(pluginId);
  }

  async dispose() {
    this.options.services.files?.stopWatching();
    this.stop?.();
    this.stop = undefined;
    this.events.publish('app.exiting');
    await this.events.flush();
    this.subscriptions.clear();
    this.events.dispose();
  }

  async changeSetting(
    record: InstalledPluginRecord,
    key: string,
    value: unknown,
    scope?: PluginSettingScope,
    reset = false
  ) {
    const { settings } = this.options.services;
    const pluginId = record.manifest.id;
    const schema = record.manifest.settings ?? {};
    const workspaceKey = this.workspaceKey;
    if (reset) await settings.reset(pluginId, schema, key, scope);
    else await settings.set(pluginId, schema, key, value, scope);
    this.options.settingChanged(pluginId);
    this.events.publish(
      'settings.changed',
      { key, scope: scope ?? { kind: 'global' } },
      { pluginId, workspaceKey }
    );
  }

  async dispatch(
    runtimeId: number,
    context: PluginRuntimeContext,
    channel: string,
    args: unknown[]
  ) {
    const pluginId = context.pluginId;
    const record = this.options.record(pluginId);
    if (!record?.enabled || record.manifest.id !== pluginId)
      throw new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_INACTIVE');
    const requireGrant = (permission: PluginPermission) => {
      if (
        !context.permissions.includes(permission) ||
        !record.approvedPermissions.includes(permission) ||
        !record.manifest.permissions.includes(permission)
      )
        throw new PluginApiError('PERMISSION_DENIED', 'Plugin permission denied: ' + permission);
    };
    const settingsPermission = (permission: 'data.settings.read' | 'data.settings.write') =>
      requireGrant(
        record.manifest.permissions.includes('settings.self') ? 'settings.self' : permission
      );
    const { storage, settings } = this.options.services;
    const name = args[0] as PluginEventName;
    const key = args[0] as string;
    const schema = record.manifest.settings ?? {};
    switch (channel) {
      case 'plugin-runtime:browser:request-share':
        requireGrant('browser.page.read');
        if (!this.options.browserRequestShare) throw new PluginApiError('TOOL_UNAVAILABLE', 'BROWSER_SHARE_UNAVAILABLE');
        return this.options.browserRequestShare(pluginId, args[0]);
      case 'plugin-runtime:browser:handoff-transition':
        if (!this.options.browserHandoffTransition) throw new PluginApiError('TOOL_UNAVAILABLE', 'BROWSER_HANDOFF_UNAVAILABLE');
        return this.options.browserHandoffTransition(pluginId, String(args[0]), String(args[1]), args[2]);
      case 'plugin-runtime:browser:handoff-get':
        if (!this.options.browserHandoffGet) throw new PluginApiError('TOOL_UNAVAILABLE', 'BROWSER_HANDOFF_UNAVAILABLE');
        return this.options.browserHandoffGet(pluginId, String(args[0]));
      case 'plugin-runtime:knowledge-editor:scoped:get-context':
        return knowledgeEditorSessions.getContextForTokenRuntime(
          String(args[0]),
          runtimeId
        );
      case 'plugin-runtime:knowledge-editor:scoped:get-asset-metadata':
        return knowledgeEditorSessions.getAssetMetadataForTokenRuntime(
          String(args[0]),
          runtimeId
        );
      case 'plugin-runtime:knowledge-editor:scoped:read-working-asset':
        return knowledgeEditorSessions.readWorkingAssetForToken(
          String(args[0]),
          runtimeId
        );
      case 'plugin-runtime:knowledge-editor:scoped:save-working-asset':
        return knowledgeEditorSessions.saveWorkingAssetForToken(
          String(args[0]),
          runtimeId,
          args[1] as never
        );
      case 'plugin-runtime:knowledge-editor:scoped:save-derived-content':
        return knowledgeEditorSessions.saveDerivedContentForToken(
          String(args[0]),
          runtimeId,
          args[1] as never
        );
      case 'plugin-runtime:knowledge-editor:scoped:export-file':
        return knowledgeEditorSessions.exportFileForToken(
          String(args[0]),
          runtimeId,
          args[1] as never
        );
      case 'plugin-runtime:knowledge-editor:scoped:set-dirty':
        return knowledgeEditorSessions.setDirtyForTokenRuntime(
          String(args[0]),
          runtimeId,
          args[1] === true
        );
      case 'plugin-runtime:knowledge-editor:scoped:set-ready':
        return knowledgeEditorSessions.setReadyForToken(
          String(args[0]),
          runtimeId,
          args[1] as never
        );
      case 'plugin-runtime:knowledge-editor:scoped:get-state':
        return knowledgeEditorSessions.getSessionStateForToken(String(args[0]), runtimeId);
      case 'plugin-runtime:knowledge-editor:scoped:request-close':
        return knowledgeEditorSessions.requestCloseForToken(String(args[0]), runtimeId);
      case 'plugin-runtime:knowledge-editor:scoped:force-close':
        return knowledgeEditorSessions.forceCloseForToken(String(args[0]), runtimeId);
      case 'plugin-runtime:knowledge:list-libraries':
        requireGrant('knowledge.read');
        requireGrant('workspace.read');
        return this.options.services.knowledge.listLibraries(context);
      case 'plugin-runtime:knowledge:list-spaces':
        requireGrant('knowledge.read');
        requireGrant('workspace.read');
        return this.options.services.knowledge.listSpaces(context, args[0]);
      case 'plugin-runtime:knowledge:list-nodes':
        requireGrant('knowledge.read');
        requireGrant('workspace.read');
        return this.options.services.knowledge.listNodes(context, args[0] as any);
      case 'plugin-runtime:knowledge:search':
        requireGrant('knowledge.read');
        requireGrant('workspace.read');
        return this.options.services.knowledge.search(context, args[0] as any);
      case 'plugin-runtime:knowledge:read-page':
        requireGrant('knowledge.read');
        requireGrant('workspace.read');
        return this.options.services.knowledge.readPage(context, args[0]);
      case 'plugin-runtime:knowledge:create-page':
        requireGrant('knowledge.write');
        requireGrant('workspace.read');
        return this.options.services.knowledge.createPage(context, args[0] as any);
      case 'plugin-runtime:knowledge:update-page':
        requireGrant('knowledge.write');
        requireGrant('workspace.read');
        return this.options.services.knowledge.updatePage(context, args[0], args[1] as any);
      case 'plugin-runtime:knowledge:delete-page':
        requireGrant('knowledge.write');
        requireGrant('workspace.read');
        return this.options.services.knowledge.deletePage(context, args[0]);
      case 'plugin-runtime:knowledge:delete-node':
        requireGrant('knowledge.write');
        requireGrant('workspace.read');
        return this.options.services.knowledge.deleteNode(context, args[0]);
      case 'plugin-runtime:todo:list-lists':
        requireGrant('todo.read');
        requireGrant('workspace.read');
        return this.options.services.todo.listLists(context);
      case 'plugin-runtime:todo:search':
        requireGrant('todo.read');
        requireGrant('workspace.read');
        return this.options.services.todo.search(context, args[0] as any);
      case 'plugin-runtime:todo:read':
        requireGrant('todo.read');
        requireGrant('workspace.read');
        return this.options.services.todo.readTodo(context, args[0]);
      case 'plugin-runtime:todo:create':
        requireGrant('todo.write');
        requireGrant('workspace.read');
        return this.options.services.todo.create(context, args[0] as any);
      case 'plugin-runtime:todo:update':
        requireGrant('todo.write');
        requireGrant('workspace.read');
        return this.options.services.todo.update(context, args[0], args[1] as any);
      case 'plugin-runtime:todo:complete':
        requireGrant('todo.write');
        requireGrant('workspace.read');
        return this.options.services.todo.complete(context, args[0]);
      case 'plugin-runtime:todo:delete':
        requireGrant('todo.write');
        requireGrant('workspace.read');
        return this.options.services.todo.delete(context, args[0]);
      case 'plugin-runtime:ssh:profiles:list':
        requireGrant('ssh.profiles.read');
        return this.options.services.ssh.listProfiles();
      case 'plugin-runtime:ssh:sessions:list':
        requireGrant('ssh.sessions.read');
        return this.options.services.ssh.listSessions(pluginId);
      case 'plugin-runtime:ssh:sessions:connect':
        requireGrant('ssh.sessions.control');
        return this.options.services.ssh.connect(pluginId, args[0] as never);
      case 'plugin-runtime:ssh:sessions:disconnect':
        requireGrant('ssh.sessions.control');
        return this.options.services.ssh.disconnect(pluginId, String(args[0]));
      case 'plugin-runtime:ssh:sessions:buffer':
        requireGrant('ssh.sessions.io');
        return this.options.services.ssh.getBufferSnapshot(pluginId, String(args[0]));
      case 'plugin-runtime:ssh:sessions:write':
        requireGrant('ssh.sessions.io');
        return this.options.services.ssh.write(pluginId, String(args[0]), args[1]);
      case 'plugin-runtime:ssh:sessions:resize':
        requireGrant('ssh.sessions.control');
        return this.options.services.ssh.resize(pluginId, String(args[0]), args[1], args[2]);
      case 'plugin-runtime:files:watch':
        requireGrant('files.read');
        return this.options.services.files.watchGrant(runtimeId, pluginId, key);
      case 'plugin-runtime:files:unwatch':
        return this.options.services.files.stopWatching({ runtimeId, pluginId, grantId: key });
      case 'plugin-runtime:system:get-resource-usage':
        requireGrant('system.metrics.read');
        if (args.length) throw new PluginApiError('INVALID_INPUT', 'SYSTEM_METRICS_INVALID_INPUT');
        if (!this.options.runtimeActive(runtimeId, pluginId))
          throw new PluginApiError('PERMISSION_DENIED', 'System metrics request expired');
        return this.options.services.system.getResourceUsage();
      case 'plugin-runtime:system:request-clipboard-text': {
        requireGrant('system.clipboard');
        const current = this.workspaceKey;
        if (!(await this.options.confirmClipboard(record.manifest.displayName))) return null;
        const assertCurrent = () => {
          if (
            current !== this.workspaceKey ||
            !this.options.runtimeActive(runtimeId, pluginId) ||
            !this.options.record(pluginId)?.approvedPermissions.includes('system.clipboard')
          )
            throw new PluginApiError('PERMISSION_DENIED', 'Clipboard request expired');
        };
        assertCurrent();
        const text = await this.options.readClipboard();
        assertCurrent();
        if (text.length > 65536)
          throw new PluginApiError('QUOTA_EXCEEDED', 'Clipboard text is too long');
        this.events.publish('clipboard.sent', {}, { pluginId, workspaceKey: current });
        return text;
      }
      case 'plugin-runtime:system:write-clipboard-text': {
        requireGrant('system.clipboard');
        const [text] = args;
        if (typeof text !== 'string' || text.length > 65536)
          throw new PluginApiError('INVALID_INPUT', 'PLUGIN_CLIPBOARD_TEXT_INVALID');
        if (!this.options.runtimeActive(runtimeId, pluginId))
          throw new PluginApiError('PERMISSION_DENIED', 'Clipboard request expired');
        this.options.writeClipboard(text);
        return;
      }
      case 'plugin-runtime:data:get-capabilities':
        return this.options.services.data.getCapabilities(
          context.permissions.filter((p) => record.approvedPermissions.includes(p))
        );
      case 'plugin-runtime:data:list-users':
        requireGrant('data.user.read');
        return this.options.services.data.listUsers(args[0] as number, args[1] as number);
      case 'plugin-runtime:data:list-projects':
        requireGrant('data.project.read');
        return this.options.services.data.listProjects(args[0] as number, args[1] as number);
      case 'plugin-runtime:i18n:locale':
        return this.options.locale();
      case 'plugin-runtime:desktop:instances': {
        const request = args[0];
        requireGrant('ui.contribute');
        if (args.length !== 1 || !isDesktopRequest(request))
          throw new PluginApiError('INVALID_INPUT', 'DESKTOP_INPUT_INVALID');
        if (managesDesktopInstances(request)) requireGrant('desktop.instances.manage');
        if (!this.options.desktop || !this.options.runtimeActive(runtimeId, pluginId))
          throw new PluginApiError('PERMISSION_DENIED', 'DESKTOP_INSTANCE_UNAVAILABLE');
        return this.options.desktop(pluginId, request);
      }
      case 'plugin-runtime:widgets:refresh': {
        requireGrant('ui.contribute');
        const widget = record.manifest.contributes.widgets?.find(
          (item) => item.id === key && (item.target ?? 'home') === 'home'
        );
        const extension = record.manifest.contributes.desktopWidgets?.find(
          (w) => w.id === key && w.render !== 'native'
        );
        if (extension && this.options.refreshDesktop && (!widget || args[1] !== undefined)) {
          if (args[1] !== undefined && typeof args[1] !== 'string')
            throw new PluginApiError('INVALID_INPUT', 'Invalid widget instance');
          if (!this.options.runtimeActive(runtimeId, pluginId))
            throw new PluginApiError('PERMISSION_DENIED', 'DESKTOP_INSTANCE_UNAVAILABLE');
          try {
            return await this.options.refreshDesktop(pluginId, key, args[1] as string | undefined);
          } catch (error) {
            if (
              !widget ||
              !(error instanceof Error) ||
              error.message !== 'DESKTOP_INSTANCE_UNAVAILABLE'
            )
              throw error;
          }
        }
        if (!widget || !widget.dataCommandId)
          throw new PluginApiError('INVALID_INPUT', 'No widget data provider');
        if (args[1] !== undefined) {
          if (typeof args[1] !== 'string')
            throw new PluginApiError('INVALID_INPUT', 'Invalid widget instance');
          await this.options.services.workspace.requireWidgetOwner(
            this.currentWorkspace,
            pluginId,
            args[1],
            key
          );
        }
        this.options.refresh({ pluginId, widgetId: key, instanceId: (args[1] as string) ?? '' });
        return;
      }
      case 'plugin-runtime:events:subscribe': {
        const current = this.subscriptions.get(runtimeId);
        if (current && current.pluginId !== pluginId)
          throw new PluginApiError('OWNER_MISMATCH', 'Invalid event owner');
        this.events.subscribe(runtimeId, pluginId, name);
        const sub = current ?? { pluginId, names: new Set<PluginEventName>() };
        sub.names.add(name);
        this.subscriptions.set(runtimeId, sub);
        return;
      }
      case 'plugin-runtime:events:unsubscribe':
        this.subscriptions.get(runtimeId)?.names.delete(name);
        this.events.unsubscribe(runtimeId, name);
        return;
      case 'plugin-runtime:settings:list':
        settingsPermission('data.settings.read');
        return settings.list(pluginId, schema, args[0] as PluginSettingScope);
      case 'plugin-runtime:settings:get':
        settingsPermission('data.settings.read');
        return settings.get(pluginId, schema, key, args[1] as PluginSettingScope);
      case 'plugin-runtime:settings:set':
        settingsPermission('data.settings.write');
        return this.changeSetting(record, key, args[1], args[2] as PluginSettingScope);
      case 'plugin-runtime:settings:reset':
        settingsPermission('data.settings.write');
        return this.changeSetting(record, key, undefined, args[1] as PluginSettingScope, true);
      case 'plugin-runtime:storage:keys':
        requireGrant('storage.self');
        return storage.listPluginStateKeys(pluginId, args[0] as string | undefined);
      case 'plugin-runtime:storage:delete':
        requireGrant('storage.self');
        await storage.deletePluginState(pluginId, key);
        break;
      case 'plugin-runtime:storage:batch':
        requireGrant('storage.self');
        await storage.batchPluginState(pluginId, args[0] as PluginStorageOperation[]);
        break;
      default:
        throw new PluginApiError('INVALID_INPUT', 'Unsupported runtime extension');
    }
    this.events.publish('plugin.stateChanged', {}, { pluginId });
  }
}
