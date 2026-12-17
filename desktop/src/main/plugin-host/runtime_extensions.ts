import type {
  InstalledPluginRecord,
  PluginPermission,
  PluginRuntimeContext,
} from '@/contracts/plugin_host';
import type {
  PluginEventEnvelope,
  PluginEventName,
  PluginSettingScope,
  PluginStorageOperation,
} from '@guyantools/plugin-sdk';
import type { HostServiceRegistry } from './host_services';
import { PluginApiError } from './plugin_api_error';
import { PluginEventBus } from './event_bus';
import { onPluginDomainEvent } from './domain_events';

export const runtimeExtensionChannels = [
  'plugin-runtime:files:watch',
  'plugin-runtime:files:unwatch',
  'plugin-runtime:system:request-clipboard-text',
  'plugin-runtime:data:get-capabilities',
  'plugin-runtime:data:list-users',
  'plugin-runtime:data:list-projects',
  'plugin-runtime:i18n:locale',
  'plugin-runtime:widgets:refresh',
  'plugin-runtime:events:subscribe',
  'plugin-runtime:events:unsubscribe',
  'plugin-runtime:settings:get',
  'plugin-runtime:settings:list',
  'plugin-runtime:settings:set',
  'plugin-runtime:settings:reset',
  'plugin-runtime:storage:delete',
  'plugin-runtime:storage:keys',
  'plugin-runtime:storage:batch',
] as const;

type Options = {
  services: HostServiceRegistry;
  record: (id: string) => InstalledPluginRecord | undefined;
  send: (runtimeId: number, event: PluginEventEnvelope) => void;
  locale: () => string;
  confirmClipboard: (displayName: string) => Promise<boolean>;
  readClipboard: () => Promise<string>;
  runtimeActive: (runtimeId: number, pluginId: string) => boolean;
  refresh: (target: { pluginId: string; widgetId: string; instanceId: string }) => void;
  workspaceChanged: () => void;
  onPublished: (event: PluginEventEnvelope) => void;
  settingChanged: (pluginId: string) => void;
  log: (pluginId: string, operation: string) => void;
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
      case 'plugin-runtime:files:watch':
        requireGrant('files.read');
        return this.options.services.files.watchGrant(runtimeId, pluginId, key);
      case 'plugin-runtime:files:unwatch':
        return this.options.services.files.stopWatching({ runtimeId, pluginId, grantId: key });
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
      case 'plugin-runtime:widgets:refresh': {
        requireGrant('ui.contribute');
        const widget = record.manifest.contributes.widgets?.find(
          (item) => item.id === key && (item.target ?? 'home') === 'home'
        );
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
