import { ref, shallowRef } from 'vue';
import {
  matchesPluginWhen,
  type PluginCommandContext,
  type PluginMenuContribution,
} from '@guyantools/plugin-sdk';
import type { PluginHostApi } from '@/contracts/plugin_host';
import { notifyError } from './useInAppNotification';

type PluginAppMenuItem = { pluginId: string; contribution: PluginMenuContribution };

export function menuWorkspaceKey() {
  return window.homeProfileApi?.getActiveProfileKey();
}

export function matchesMenu(
  api: PluginHostApi,
  { pluginId, contribution }: PluginAppMenuItem,
  context: PluginCommandContext
) {
  if (context.source !== contribution.target) return false;
  if (context.widget?.pluginId && context.widget.pluginId !== pluginId) return false;
  if (api.executeMenuCommand === undefined)
    return contribution.when === undefined && contribution.input === undefined;
  if (
    typeof api.executeMenuCommand !== 'function' ||
    !matchesPluginWhen(contribution.when, context)
  )
    return false;
  switch (contribution.input) {
    case undefined:
      return true;
    case 'text':
      return context.selection?.hasText === true;
    case 'file':
      return (
        context.selection?.count === 1 &&
        context.resource?.origin === 'local' &&
        context.resource.kind !== 'directory'
      );
    default:
      return false;
  }
}

export async function dispatchMenu(
  api: PluginHostApi,
  item: PluginAppMenuItem,
  context: PluginCommandContext
) {
  if (!matchesMenu(api, item, context)) return;
  if (api.executeMenuCommand === undefined) {
    await api.executePluginCommand(item.pluginId, item.contribution.commandId);
  } else {
    await api.executeMenuCommand(item.pluginId, item.contribution.id, context);
  }
}

export function usePluginAppMenu() {
  const visible = ref(false);
  const items = shallowRef<PluginAppMenuItem[]>([]);
  let revision = 0;
  let unsubscribe: (() => void) | undefined;
  let context: PluginCommandContext;

  async function open(): Promise<void> {
    close();
    const request = revision;
    visible.value = true;
    const api = window.pluginHostApi;
    if (!api) return;
    try {
      unsubscribe = api.onContributionsChanged?.(close);
      const [contributions, workspaceKey] = await Promise.all([
        api.listContributions(),
        menuWorkspaceKey(),
      ]);
      if (request !== revision || !visible.value) return;
      context = { source: 'app', workspaceKey };
      items.value = contributions.menus.filter((item) => matchesMenu(api, item, context));
    } catch (error) {
      if (request === revision) notifyError(error, '插件菜单加载失败');
    }
  }

  function close(): void {
    ++revision;
    unsubscribe?.();
    unsubscribe = undefined;
    visible.value = false;
    items.value = [];
  }

  async function execute(item: PluginAppMenuItem): Promise<void> {
    if (!visible.value || !items.value.includes(item)) return;
    close();
    try {
      if (window.pluginHostApi) await dispatchMenu(window.pluginHostApi, item, context);
    } catch (error) {
      notifyError(error, '插件命令执行失败：' + item.contribution.title);
    }
  }

  return { visible, items, open, close, execute };
}
