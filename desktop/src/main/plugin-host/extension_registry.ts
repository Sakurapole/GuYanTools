import {
  isCommandAllowed,
  isPluginExtensionLocation,
  mainWindowTree,
  validateMainWindowEvent,
  type MainWindowEvent,
  type MainWindowCommandInput,
  type MainWindowContent,
  matchesPluginWhen,
  pluginExtensionPermissions,
  type PluginCommandContext,
  type PluginCommandContribution,
  type PluginExtensionContext,
  type PluginExtensionContribution,
  type PluginExtensionItem,
  type PluginExtensionLocation,
  type PluginWidgetContribution,
} from '@guyantools/plugin-sdk';
import { PluginApiError } from './plugin_api_error';

interface ExtensionPlugin {
  enabled: boolean;
  status: string;
  approvedPermissions: readonly string[];
  manifest: {
    id: string;
    displayName: string;
    permissions: readonly string[];
    contributes: {
      commands?: readonly PluginCommandContribution[];
      extensions?: readonly PluginExtensionContribution[];
      widgets?: readonly PluginWidgetContribution[];
    };
  };
}

type Source = 'menu' | 'widget' | 'main-window';
export interface PluginExtensionRegistryOptions {
  listPlugins: () => readonly ExtensionPlugin[];
  getWorkspaceKey: () => string;
  showMainWindowItem?: (pluginId: string, itemId: string) => boolean;
  invoke: (
    pluginId: string,
    commandId: string,
    source: Source,
    payload?: MainWindowCommandInput
  ) => unknown;
}

interface Binding {
  item: PluginExtensionItem;
  commandId: string;
  source: Source;
  returnsContent: boolean;
  owner: ExtensionPlugin;
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new PluginApiError('INVALID_INPUT', 'PLUGIN_EXTENSION_CONTEXT_INVALID');
}
function keys(value: unknown, allowed: string[]) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => allowed.includes(key))
  );
}

function conditions(
  location: PluginExtensionLocation,
  input: PluginExtensionContext,
  workspaceKey: string
): PluginCommandContext {
  check(isPluginExtensionLocation(location));
  const contextual =
    location === 'knowledge.toolbar' || location === 'file.preview' || location === 'quick-launch';
  keys(input, contextual ? ['resource', 'selection'] : []);
  const result: PluginCommandContext = {
    source: 'extension',
    workspaceKey: workspaceKey || undefined,
  };
  if (input.resource !== undefined) {
    keys(input.resource, ['origin', 'kind', 'extension']);
    const { origin, kind, extension } = input.resource;
    check(
      ['local', 'ftp', 'knowledge'].includes(origin) &&
        ['file', 'directory', 'image', 'video', 'markdown', 'document'].includes(kind)
    );
    check(location !== 'knowledge.toolbar' || origin === 'knowledge');
    check(
      extension === undefined ||
        (typeof extension === 'string' && /^[a-z0-9_-]{1,32}$/.test(extension))
    );
    result.resource = { origin, kind, extension };
  }
  if (input.selection !== undefined) {
    keys(input.selection, ['count', 'hasText']);
    const { count, hasText } = input.selection;
    check(
      Number.isSafeInteger(count) &&
        count >= 0 &&
        (hasText === undefined || typeof hasText === 'boolean')
    );
    result.selection = { count, hasText };
  }
  return result;
}

/** Resolve against the current registry for both display and execution. No cached routes or handlers. */
export class PluginExtensionRegistry {
  constructor(private readonly options: PluginExtensionRegistryOptions) {}

  private resolve(location: PluginExtensionLocation, input: PluginExtensionContext) {
    const context = conditions(location, input, this.options.getWorkspaceKey());
    const bindings: Binding[] = [];
    for (const record of this.options.listPlugins()) {
      if (!record.enabled || record.status !== 'enabled') continue;
      const { id: pluginId, displayName: pluginName, permissions, contributes } = record.manifest;
      if (
        !pluginExtensionPermissions(location).every(
          (p) => permissions.includes(p) && record.approvedPermissions.includes(p)
        )
      )
        continue;
      const commands = new Map(
        contributes.commands?.map((command) => [command.id, command] as const)
      );
      const add = (
        id: string,
        title: string,
        commandId: string,
        source: Source,
        order = 0,
        presentation?: Pick<PluginExtensionContribution, 'icon' | 'content' | 'position'>
      ) => {
        const command = commands.get(commandId);
        if (
          !command ||
          !commandId.startsWith(pluginId + '.') ||
          !isCommandAllowed(command, source) ||
          command.arguments?.some((arg) => arg.required)
        )
          return;
        bindings.push({
          item: {
            pluginId,
            pluginName,
            id,
            title,
            location,
            order,
            ...(presentation?.icon ? { icon: presentation.icon } : {}),
            ...(presentation?.content ? { content: presentation.content } : {}),
            ...(presentation?.position ? { position: presentation.position } : {}),
          },
          owner: record,
          returnsContent: command.resultType === 'object',
          commandId,
          source,
        });
      };
      for (const extension of contributes.extensions ?? []) {
        if (extension.location !== location || !matchesPluginWhen(extension.when, context))
          continue;
        if (location === 'main.floating') {
          if (this.options.showMainWindowItem?.(pluginId, extension.id) === false) continue;
          add(
            extension.id,
            extension.title,
            extension.commandId,
            'main-window',
            extension.order,
            extension
          );
        } else add(extension.id, extension.title, extension.commandId, 'menu', extension.order);
      }
      // Reserved widget targets are explicit buttons only. Never auto-run data commands.
      const target =
        location === 'sidebar.left' ? 'sidebar' : location === 'settings' ? 'settings' : undefined;
      if (!target) continue;
      for (const widget of contributes.widgets ?? []) {
        if ((widget.render && widget.render !== 'declarative') || widget.target !== target)
          continue;
        const prefix = 'widget:' + encodeURIComponent(widget.id);
        if (widget.actionId)
          add(prefix, widget.actionLabel || widget.title, widget.actionId, 'widget');
        for (const action of widget.actions ?? [])
          add(
            prefix + ':' + encodeURIComponent(action.id),
            action.label,
            action.commandId,
            'widget'
          );
      }
    }
    return bindings;
  }

  list(
    location: PluginExtensionLocation,
    context: PluginExtensionContext = {}
  ): PluginExtensionItem[] {
    return this.resolve(location, context)
      .map((binding) => binding.item)
      .sort(
        (a, b) =>
          a.order - b.order || a.pluginId.localeCompare(b.pluginId) || a.id.localeCompare(b.id)
      );
  }

  async execute(
    pluginId: string,
    id: string,
    location: PluginExtensionLocation,
    context: PluginExtensionContext = {},
    event?: MainWindowEvent
  ): Promise<MainWindowContent | void> {
    const resolve = () =>
      this.resolve(location, context).filter(
        ({ item }) => item.pluginId === pluginId && item.id === id
      );
    const matches = resolve();
    if (matches.length !== 1)
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_EXTENSION_UNAVAILABLE');
    const { commandId, source, item, owner, returnsContent } = matches[0];
    if (!item.content) {
      check(event === undefined);
      await this.options.invoke(pluginId, commandId, source);
      return;
    }

    const tree = mainWindowTree(item.content);
    validateMainWindowEvent(event, tree);
    const result = await this.options.invoke(pluginId, commandId, source, {
      extensionId: id,
      event,
    });
    if (!returnsContent) return;
    // A response can arrive after revocation, replacement, or hiding the control.
    const current = resolve();
    if (current.length !== 1 || current[0].owner !== owner || current[0].commandId !== commandId)
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_EXTENSION_UNAVAILABLE');
    return { root: mainWindowTree(result as MainWindowContent, tree).root };
  }
}
