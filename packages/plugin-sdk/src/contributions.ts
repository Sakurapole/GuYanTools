import { validateExtensionContributions, type PluginExtensionContribution } from './extensions.js';
import { validateQuickLaunchContributions } from './quick_launch.js';
import {
  isCommandAllowed,
  validateCommandContributions,
  type PluginCommandSource,
} from './commands.js';
import { validateMenuContributions, type PluginMenuContribution } from './context.js';
import { validateEventContributions, type PluginEventContribution } from './events.js';
import { validateWidgetContributions, type PluginWidgetContribution } from './widgets.js';
import { validatePluginWindowContributions, type PluginWindowContribution } from './windows.js';
import { validateTrayContributions, type PluginTrayContribution } from './tray.js';

export function validateCommandBindings(
  pluginId: string,
  permissions: readonly string[] | undefined,
  input: {
    commands?: unknown;
    pages?: { id: string }[];
    quickLaunch?: unknown;
    extensions?: PluginExtensionContribution[];
    widgets?: PluginWidgetContribution[];
    windows?: PluginWindowContribution[];
    menus?: PluginMenuContribution[];
    tray?: PluginTrayContribution;
    events?: PluginEventContribution[];
    backgroundTasks?: { id: string }[];
    shortcuts?: { commandId: string }[];
  }
) {
  validateCommandContributions(input.commands, pluginId);
  const commands = new Map(input.commands?.map((command) => [command.id, command] as const));
  const ids = new Set(commands.keys());
  validateQuickLaunchContributions(input.quickLaunch, input.commands);
  validatePluginWindowContributions(
    input.windows,
    new Set(input.pages?.map((page) => page.id)),
    permissions
  );
  validateExtensionContributions(input.extensions, ids, permissions);
  validateWidgetContributions(
    input.widgets,
    ids,
    permissions,
    new Set(input.pages?.map((page) => page.id)),
    new Set(input.windows?.map((window) => window.id))
  );
  validateMenuContributions(input.menus, ids);
  validateTrayContributions(input.tray, commands, permissions);
  validateEventContributions(input.events, ids, permissions);
  const check = (id: string | undefined, source: PluginCommandSource) => {
    if (id === undefined) return;
    const command = commands.get(id);
    if (!command || !isCommandAllowed(command, source)) {
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: command ' + id + ' unavailable for ' + source);
    }
  };
  for (const widget of input.widgets ?? []) {
    if (widget.target !== undefined && widget.target !== 'home') continue;
    check(widget.actionId, 'widget');
    for (const action of widget.actions ?? []) check(action.commandId, 'widget');
    check(widget.dataCommandId, 'widget');
  }
  for (const extension of input.extensions ?? []) {
    check(extension.commandId, extension.location === 'main.floating' ? 'main-window' : 'menu');
    if (
      extension.location === 'main.floating' &&
      commands.get(extension.commandId)?.arguments?.some((arg) => arg.required)
    )
      throw new Error('PLUGIN_CONTRIBUTION_INVALID: main window actions cannot require arguments');
  }
  for (const menu of input.menus ?? [])
    check(menu.commandId, menu.target === 'context' ? 'context' : 'menu');
  for (const trigger of input.events ?? []) check(trigger.commandId, 'event');
  if (Array.isArray(input.backgroundTasks))
    for (const task of input.backgroundTasks) check(task?.id, 'background');
  if (Array.isArray(input.shortcuts))
    for (const shortcut of input.shortcuts) check(shortcut?.commandId, 'shortcut');
}
