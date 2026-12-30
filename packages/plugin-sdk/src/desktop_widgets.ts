import { isCommandAllowed, type PluginCommandContribution } from './commands.js';
import { isRemoteWidgetEntry, type PluginWidgetSize } from './widgets.js';
import {
  isDesktopCard,
  type PluginDesktopCard,
  type PluginDesktopWidgetRender,
} from './desktop_instances.js';

export type { PluginDesktopWidgetRender } from './desktop_instances.js';

export interface PluginDesktopWidgetContribution {
  id: string;
  title: string;
  description?: string;
  render: PluginDesktopWidgetRender;
  /** Content for the shared Slint desktop surface. No separate Web window. */
  card?: PluginDesktopCard;
  /** Required for native components and must reference a desktop-widget native window. */
  windowId?: string;
  /** A dist/ module key for the pooled worker. This is never a URL for the desktop window. */
  entry?: string;
  size?: PluginWidgetSize;
  minSize?: PluginWidgetSize;
  maxSize?: PluginWidgetSize;
  alwaysOnTop?: boolean;
  clickThrough?: boolean;
  /** Declarative panels resolve these commands under their owner's widget scope. */
  dataCommandId?: string;
  actionId?: string;
  actionLabel?: string;
}

const ID = /^[a-z0-9][a-z0-9.-]*$/;

function validSize(value: unknown): value is PluginWidgetSize {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Number.isInteger((value as PluginWidgetSize).colSpan) &&
    Number.isInteger((value as PluginWidgetSize).rowSpan) &&
    (value as PluginWidgetSize).colSpan >= 1 &&
    (value as PluginWidgetSize).colSpan <= 12 &&
    (value as PluginWidgetSize).rowSpan >= 1 &&
    (value as PluginWidgetSize).rowSpan <= 12
  );
}

function validBoolean(value: unknown) {
  return value === undefined || typeof value === 'boolean';
}

function validBounds(item: PluginDesktopWidgetContribution) {
  if (item.size !== undefined && !validSize(item.size)) return false;
  if (item.minSize !== undefined && !validSize(item.minSize)) return false;
  if (item.maxSize !== undefined && !validSize(item.maxSize)) return false;
  if (item.minSize && item.maxSize) {
    if (item.minSize.colSpan > item.maxSize.colSpan || item.minSize.rowSpan > item.maxSize.rowSpan)
      return false;
  }
  if (item.size && item.minSize) {
    if (item.size.colSpan < item.minSize.colSpan || item.size.rowSpan < item.minSize.rowSpan)
      return false;
  }
  if (item.size && item.maxSize) {
    if (item.size.colSpan > item.maxSize.colSpan || item.size.rowSpan > item.maxSize.rowSpan)
      return false;
  }
  return true;
}

/** Validate the public desktop component declaration before it enters the host registry. */
export function validateDesktopWidgetContributions(
  value: unknown,
  permissions: readonly string[] | undefined,
  nativeWindows?: readonly { id: string; role: string }[],
  pluginId?: string,
  commands: readonly PluginCommandContribution[] = []
): asserts value is PluginDesktopWidgetContribution[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value))
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: desktopWidgets must be an array');
  if (value.length > 32)
    throw new Error('PLUGIN_CONTRIBUTION_INVALID: desktopWidgets has too many entries');
  if (!value.length) return;
  if (!Array.isArray(permissions) || !permissions.includes('ui.contribute'))
    throw new Error('PLUGIN_PERMISSION_INVALID: desktopWidgets require ui.contribute');

  const ids = new Set<string>();
  for (const raw of value) {
    const item = raw as PluginDesktopWidgetContribution;
    const label = `desktopWidgets.${item?.id ?? 'unknown'}`;
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      typeof item.id !== 'string' ||
      !ID.test(item.id) ||
      ids.has(item.id) ||
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      !['native', 'remote', 'declarative', 'card'].includes(item.render) ||
      !validBounds(item) ||
      !validBoolean(item.alwaysOnTop) ||
      !validBoolean(item.clickThrough)
    )
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid ' + label);
    if (item.description !== undefined && typeof item.description !== 'string')
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: invalid ' + label + '.description');

    if (
      item.id.length > 128 ||
      item.title.length > 128 ||
      (item.description?.length ?? 0) > 1024 ||
      (item.render !== 'card' && item.card !== undefined) ||
      (item.render !== 'declarative' &&
        item.render !== 'card' &&
        (item.actionId !== undefined ||
          item.dataCommandId !== undefined ||
          item.actionLabel !== undefined))
    )
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: ' + label);
    if (nativeWindows?.length && item.render !== 'native' && item.render !== 'card')
      throw new Error('PLUGIN_RUNTIME_INCOMPATIBLE: ' + label + ' requires a pooled worker');
    if (item.render === 'card') {
      if (
        !isDesktopCard(item.card) ||
        [...item.title].length > 32 ||
        /\p{Cc}/u.test(item.title) ||
        item.entry !== undefined ||
        item.actionLabel !== undefined ||
        item.alwaysOnTop ||
        !!item.card.actions !== !!item.actionId ||
        (!item.dataCommandId && !item.card.initial) ||
        (!item.dataCommandId && item.card.initial?.refreshAfterMs !== undefined) ||
        (!nativeWindows?.length && item.windowId !== undefined)
      )
        throw new Error('PLUGIN_CONTRIBUTION_INVALID: ' + label + '.card');
    }
    if (item.render === 'declarative' || item.render === 'card') {
      if (
        item.actionLabel !== undefined &&
        (typeof item.actionLabel !== 'string' || !item.actionLabel.trim() || !item.actionId)
      )
        throw new Error('PLUGIN_CONTRIBUTION_INVALID: ' + label + '.actionLabel');
      for (const id of [item.dataCommandId, item.actionId]) {
        if (id === undefined) continue;
        if (!permissions.includes('commands.execute'))
          throw new Error('PLUGIN_PERMISSION_INVALID: ' + label + ' requires commands.execute');
        const command = commands.find((c) => c.id === id);
        if (
          typeof id !== 'string' ||
          !command ||
          !isCommandAllowed(command, 'widget') ||
          (item.render === 'card' &&
            (command.visibility !== 'widget' || command.resultType !== 'object')) ||
          (pluginId && !id.startsWith(pluginId + '.'))
        )
          throw new Error('PLUGIN_CONTRIBUTION_INVALID: ' + label + ' invalid widget command');
      }
    }
    if (item.render === 'native' || (item.render === 'card' && nativeWindows?.length)) {
      if (!permissions.includes('ui.native-window'))
        throw new Error('PLUGIN_PERMISSION_INVALID: ' + label + ' requires ui.native-window');
      if (
        typeof item.windowId !== 'string' ||
        !item.windowId.trim() ||
        !Array.isArray(nativeWindows)
      )
        throw new Error('PLUGIN_CONTRIBUTION_INVALID: ' + label + '.windowId');
      const window = nativeWindows.find((candidate) => candidate?.id === item.windowId);
      if (!window || window.role !== 'desktop-widget')
        throw new Error('PLUGIN_CONTRIBUTION_INVALID: ' + label + '.windowId');
      if (item.entry !== undefined)
        throw new Error('PLUGIN_CONTRIBUTION_INVALID: ' + label + '.entry');
    } else if (item.render === 'remote') {
      if (!isRemoteWidgetEntry(item.entry) || !item.entry.startsWith('dist/'))
        throw new Error('PLUGIN_ENTRY_INVALID: ' + label + '.entry');
      if (item.windowId !== undefined)
        throw new Error('PLUGIN_CONTRIBUTION_INVALID: ' + label + '.windowId');
    } else if (item.windowId !== undefined || item.entry !== undefined) {
      throw new Error(
        'PLUGIN_CONTRIBUTION_INVALID: ' + label + ' does not accept entry or windowId'
      );
    }
    if (pluginId && item.id.startsWith(pluginId + '.'))
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: desktop widget id must be plugin-relative');
    ids.add(item.id);
  }
}
