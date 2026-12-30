import { validateMenuContributions, type PluginCommandContext } from './context.js';
import {
  isMainWindowIcon,
  mainWindowTree,
  validateMainWindowPosition,
  type MainWindowContent,
  type PluginMainWindowPosition,
} from './main_window.js';

export const PLUGIN_EXTENSION_LOCATIONS = Object.freeze([
  'toolbar',
  'statusbar',
  'main.floating',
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

interface MainWindowPresentation {
  /** A Lucide icon name for a compact action, or an interactive Remote UI tree. */
  icon?: string;
  content?: MainWindowContent;
}

export interface PluginExtensionContribution extends MainWindowPresentation {
  id: string;
  location: PluginExtensionLocation;
  title: string;
  commandId: string;
  when?: string;
  order?: number;
  position?: PluginMainWindowPosition;
}

/** Host-rendered action. IPC callers never choose the bound command. */
export interface PluginExtensionItem extends MainWindowPresentation {
  pluginId: string;
  pluginName: string;
  id: string;
  location: PluginExtensionLocation;
  title: string;
  order: number;
  position?: PluginMainWindowPosition;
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
  if (location === 'main.floating')
    return ['ui.contribute', 'commands.execute', 'ui.main-window'] as const;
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
        (key) =>
          !['id', 'title', 'location', 'commandId', 'when', 'order'].includes(key) &&
          !(entry.location === 'main.floating' && ['icon', 'content', 'position'].includes(key))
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
      if (entry.location === 'main.floating') {
        if (
          entry.icon !== undefined &&
          (!isMainWindowIcon(entry.icon) || entry.content !== undefined)
        )
          throw invalid();
        if (entry.content !== undefined) mainWindowTree(entry.content);
        if (entry.position !== undefined) validateMainWindowPosition(entry.position);
      }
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
