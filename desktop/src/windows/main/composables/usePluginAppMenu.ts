import { ref, shallowRef } from 'vue';
import {
  matchesPluginWhen,
  type PluginCommandContext,
  type PluginMenuContribution,
} from '@guyantools/plugin-sdk';
import type { HostOverlayApi } from '@/contracts/host_overlay';
import type {
  PluginContributionsSummary,
  PluginHostApi,
  PluginPageDescriptor,
  PluginPageOpenTarget,
} from '@/contracts/plugin_host';
import { notifyError } from './useInAppNotification';

type PluginAppMenuItem = { pluginId: string; contribution: PluginMenuContribution };
type PluginAppMenuPage = { page: PluginPageDescriptor; title: string } & (
  { mode: 'main'; windowId?: never } | { mode: 'window' | 'both'; windowId: string }
);

function getPageEntries({ pages, windows }: PluginContributionsSummary): PluginAppMenuPage[] {
  const entries: PluginAppMenuPage[] = [];
  for (const page of pages) {
    // Match the first window for this page, as the host does in resolvePluginPageTarget.
    const standalone = windows?.find(
      ({ pluginId, contribution }) =>
        pluginId === page.pluginId && contribution.pageId === page.pageId
    )?.contribution;
    if (standalone && page.openMode !== 'main') {
      const windowOnly = page.openMode === 'window';
      entries.push({
        page,
        title: windowOnly ? standalone.title : page.title,
        mode: windowOnly ? 'window' : 'both',
        windowId: standalone.id,
      });
    } else if (page.openMode !== 'window') {
      entries.push({ page, title: page.title, mode: 'main' });
    }
  }
  return entries;
}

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
  const loading = ref(false);
  const pages = shallowRef<PluginAppMenuPage[]>([]);
  const items = shallowRef<PluginAppMenuItem[]>([]);
  let revision = 0;
  let unsubscribe: (() => void) | undefined;
  let context: PluginCommandContext;

  async function open(onContributionsChanged = close): Promise<void> {
    close();
    const request = revision;
    visible.value = true;
    const api = window.pluginHostApi;
    if (!api) return;
    loading.value = true;
    try {
      unsubscribe = api.onContributionsChanged?.(onContributionsChanged);
      const [contributions, workspaceKey] = await Promise.all([
        api.listContributions(),
        menuWorkspaceKey(),
      ]);
      if (request !== revision || !visible.value) return;
      context = { source: 'app', workspaceKey };
      pages.value = getPageEntries(contributions);
      items.value = contributions.menus.filter((item) => matchesMenu(api, item, context));
    } catch (error) {
      if (request === revision) notifyError(error, '插件菜单加载失败');
    } finally {
      if (request === revision) loading.value = false;
    }
  }

  function close(): void {
    ++revision;
    unsubscribe?.();
    unsubscribe = undefined;
    visible.value = false;
    loading.value = false;
    pages.value = [];
    items.value = [];
  }

  async function openPage(
    item: PluginAppMenuPage,
    mode: PluginPageOpenTarget['mode'],
    navigate: (page: PluginPageDescriptor) => void | Promise<void>,
    overlay?: Pick<HostOverlayApi, 'dispatch' | 'finish'>
  ) {
    if (!visible.value || !pages.value.includes(item)) return;
    if (item.mode !== 'both' && item.mode !== mode) return;
    close();
    try {
      if (mode === 'window' && item.windowId) {
        // Finishing the overlay returns focus to the main window. Do it before focusing a plugin.
        if (overlay) await overlay.finish();
        await window.pluginHostApi?.openPluginWindow(item.page.pluginId, item.windowId);
      } else if (overlay) {
        await overlay.dispatch({ type: 'activate-tab', url: item.page.routePath });
      } else {
        await navigate(item.page);
      }
    } catch (error) {
      notifyError(error, '插件页面打开失败：' + item.title);
    }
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

  return { visible, loading, pages, items, open, close, openPage, execute };
}
