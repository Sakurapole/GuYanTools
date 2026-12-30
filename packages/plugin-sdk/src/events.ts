// A null grant is reserved for application signals with no private payload.
export const PLUGIN_EVENT_PERMISSIONS = Object.freeze({
  'settings.changed': 'data.settings.read',
  'workspace.changed': 'workspace.read',
  'widget.created': 'ui.contribute',
  'widget.deleted': 'ui.contribute',
  'widget.visible': 'ui.contribute',
  'widget.hidden': 'ui.contribute',
  'widget.resized': 'ui.contribute',
  'desktop.instance': 'ui.contribute',
  'plugin.stateChanged': 'storage.self',
  'app.started': null,
  'app.exiting': null,
  'app.foreground': null,
  'app.background': null,
  'theme.changed': null,
  'network.changed': 'network.fetch',
  'downloads.completed': 'downloads.manage',
  'downloads.failed': 'downloads.manage',
  'ssh.connected': 'data.project.read',
  'ssh.disconnected': 'data.project.read',
  'ssh.session.changed': 'ssh.sessions.read',
  'ssh.output': 'ssh.sessions.read',
  'ftp.uploaded': 'data.project.read',
  'ftp.downloaded': 'data.project.read',
  'knowledge.created': 'knowledge.read',
  'knowledge.updated': 'knowledge.read',
  'knowledge.deleted': 'knowledge.read',
  'todo.created': 'todo.read',
  'todo.completed': 'todo.read',
  'todo.due': 'todo.read',
  'clipboard.sent': 'system.clipboard',
  'files.selected': 'files.read',
  'files.imported': 'files.read',
  'files.changed': 'files.read',
} as const);

export type PluginEventName = keyof typeof PLUGIN_EVENT_PERMISSIONS;

export function isPluginEventName(name: unknown): name is PluginEventName {
  return typeof name === 'string' && Object.hasOwn(PLUGIN_EVENT_PERMISSIONS, name);
}

type WidgetData = { widgetId?: string; instanceId?: string; colSpan?: number; rowSpan?: number };
type FileData = { count?: number };
interface EventData {
  'theme.changed': { mode?: 'light' | 'dark' };
  'network.changed': { online?: boolean };
  'settings.changed': {
    key?: string;
    scope?: 'global' | 'workspace' | 'widget';
    instanceId?: string;
  };
  'widget.created': WidgetData;
  'widget.deleted': WidgetData;
  'widget.visible': WidgetData;
  'widget.hidden': WidgetData;
  'desktop.instance': import('./desktop_instances.js').PluginDesktopChange;
  'widget.resized': WidgetData;
  'downloads.completed': { downloadId?: string };
  'downloads.failed': { downloadId?: string };
  'ssh.session.changed': { sessionId?: string; status?: string };
  'ssh.output': { sessionId?: string; bytes?: number; bufferGeneration?: number };
  'files.selected': FileData;
  'files.imported': FileData;
  'files.changed': FileData;
}

/** A notification only. Reading the underlying resource still requires a host grant. */
export type PluginEventEnvelope<N extends PluginEventName = PluginEventName> = {
  [K in N]: {
    readonly id: string;
    readonly name: K;
    /** Unix time in milliseconds. */
    readonly timestamp: number;
    readonly workspaceKey?: string;
    readonly pluginId?: string;
    readonly correlationId?: string;
    readonly data: K extends keyof EventData
      ? Readonly<EventData[K]>
      : Readonly<Record<string, never>>;
  };
}[N];

export interface PluginEventContribution {
  event: PluginEventName;
  commandId: string;
}

export const PLUGIN_EVENT_COMMAND_PERMISSIONS = Object.freeze([
  'background.run',
  'commands.execute',
] as const);

/** Shared by packaging and installation. Each event-command pair is one trigger. */
export function validateEventContributions(
  entries: unknown,
  commandIds: ReadonlySet<string>,
  permissions: readonly string[] | undefined
): void {
  if (entries === undefined) return;
  if (!Array.isArray(entries) || entries.length > 32) {
    throw new Error(
      'PLUGIN_CONTRIBUTION_INVALID: contributes.events must be an array of at most 32 entries'
    );
  }
  const pairs = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    const field = 'contributes.events[' + index + ']';
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      !Object.hasOwn(entry, 'event') ||
      !Object.hasOwn(entry, 'commandId') ||
      Object.keys(entry).length !== 2 ||
      !isPluginEventName(entry.event) ||
      typeof entry.commandId !== 'string' ||
      !entry.commandId.trim() ||
      !commandIds.has(entry.commandId)
    ) {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid event or command in ' + field);
    }
    const event: PluginEventName = entry.event;
    const pair = event + ':' + entry.commandId;
    if (pairs.has(pair))
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: duplicate trigger in ' + field);
    pairs.add(pair);
    for (const required of [...PLUGIN_EVENT_COMMAND_PERMISSIONS, PLUGIN_EVENT_PERMISSIONS[event]]) {
      if (required === 'data.settings.read' && permissions?.includes('settings.self')) continue;
      if (required && (!Array.isArray(permissions) || !permissions.includes(required))) {
        throw new Error('PLUGIN_PERMISSION_INVALID: ' + field + ' requires ' + required);
      }
    }
  }
}
