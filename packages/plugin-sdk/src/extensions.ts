import { validateMenuContributions, type PluginCommandContext } from './context.js';

export const PLUGIN_EXTENSION_LOCATIONS = Object.freeze([
  'toolbar',
  'statusbar',
  'sidebar.left',
  'sidebar.right',
  'tray',
  'settings',
  'file.preview',
  'knowledge.toolbar',
  'notification',
  'home',
  'quick-launch',
] as const);
export type PluginExtensionLocation = (typeof PLUGIN_EXTENSION_LOCATIONS)[number];

export interface PluginExtensionContribution {
  id: string;
  location: PluginExtensionLocation;
  title: string;
  commandId: string;
  when?: string;
  order?: number;
}

/** Host-rendered action. IPC callers never choose the bound command. */
export interface PluginExtensionItem {
  pluginId: string;
  pluginName: string;
  id: string;
  location: PluginExtensionLocation;
  title: string;
  order: number;
}

/** Only condition metadata. The host supplies source and workspace. */
export interface PluginExtensionContext {
  resource?: Pick<NonNullable<PluginCommandContext['resource']>, 'origin' | 'kind' | 'extension'>;
  selection?: Pick<NonNullable<PluginCommandContext['selection']>, 'count' | 'hasText'>;
}

export function isPluginExtensionLocation(value: unknown): value is PluginExtensionLocation {
  return (
    typeof value === 'string' && PLUGIN_EXTENSION_LOCATIONS.some((location) => location === value)
  );
}

export function pluginExtensionPermissions(location: PluginExtensionLocation) {
  return location === 'notification'
    ? (['ui.contribute', 'commands.execute', 'system.notifications'] as const)
    : (['ui.contribute', 'commands.execute'] as const);
}

export function validateExtensionContributions(
  entries: unknown,
  commandIds: ReadonlySet<string>,
  permissions: readonly string[] | undefined
): void {
  if (entries === undefined) return;
  if (!Array.isArray(entries) || entries.length > 64)
    throw new Error(
      'PLUGIN_CONTRIBUTION_INVALID: extensions must be an array of at most 64 actions'
    );
  const ids = new Set<string>();
  for (const [index, entry] of (entries as PluginExtensionContribution[]).entries()) {
    const invalid = () =>
      new Error('PLUGIN_CONTRIBUTION_INVALID: invalid extensions[' + index + ']');
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      Object.keys(entry).some(
        (key) => !['id', 'title', 'location', 'commandId', 'when', 'order'].includes(key)
      ) ||
      !isPluginExtensionLocation(entry.location) ||
      typeof entry.id !== 'string' ||
      entry.id.startsWith('widget:') ||
      ids.has(entry.id) ||
      (entry.order !== undefined && !Number.isSafeInteger(entry.order))
    )
      throw invalid();
    // Use the very same identifier, command reference and when grammar as the menu host.
    try {
      validateMenuContributions([{ ...entry, target: 'app' }], commandIds);
    } catch {
      throw invalid();
    }
    ids.add(entry.id);
    for (const grant of pluginExtensionPermissions(entry.location)) {
      if (!Array.isArray(permissions) || !permissions.includes(grant))
        throw new Error('PLUGIN_PERMISSION_INVALID: extensions[' + index + '] requires ' + grant);
    }
  }
}
