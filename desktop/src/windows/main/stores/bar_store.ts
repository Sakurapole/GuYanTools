import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { APP_INTERNAL_FUNCTIONS } from '@/contracts/app_config';
import { useAppConfigStore } from './app_config_store';
import { choosePreviousTab } from '../tab_history';
import { getOpenedTaskTabs, initialOpenedTabIds } from './opened_tabs';
import { getPageIcon } from '../page_management';

export type AppTabKind = 'internal' | 'runtime';

export interface AppTabDefinition {
  id: string;
  name: string;
  url: string;
  icon?: string;
  faviconUrl?: string;
  active: boolean;
  closable: boolean;
  kind: AppTabKind;
}

const INTERNAL_TABS: AppTabDefinition[] = APP_INTERNAL_FUNCTIONS.filter(
  (item) => !item.devOnly || import.meta.env.DEV
).map((item) => ({
  id: item.id,
  name: item.label,
  url: item.route,
  icon: item.icon,
  active: item.id === 'home',
  closable: false,
  kind: 'internal',
}));

function iconForWebview(faviconUrl: string | undefined) {
  return faviconUrl ? `image:${faviconUrl}` : 'iconify:lucide:globe-2';
}

function cloneTab(tab: AppTabDefinition): AppTabDefinition {
  return { ...tab };
}

function resolveWebviewUrlFromRoute(routePath: string): string {
  const [path, query = ''] = routePath.split('?');
  if (path !== '/webview') return '';
  const rawUrl = new URLSearchParams(query).get('url');
  if (!rawUrl) return '';
  try {
    return decodeURIComponent(rawUrl);
  } catch {
    return rawUrl;
  }
}

export const useBarStore = defineStore('bar', () => {
  const appConfigStore = useAppConfigStore();
  const sidebarVisible = ref(false);
  const tabPages = ref<AppTabDefinition[]>([]);
  const openedTabIds = ref<Set<string>>(new Set());
  const activationHistory = ref<string[]>([]);

  const toggleSidebar = () => {
    sidebarVisible.value = !sidebarVisible.value;
  };
  const setSidebarVisible = (visible: boolean) => {
    sidebarVisible.value = visible;
  };

  function configuredInternalTabs(): AppTabDefinition[] {
    return INTERNAL_TABS.map((tab) => ({
      ...cloneTab(tab),
      icon: getPageIcon(
        tab.url,
        appConfigStore.config.pageManagement,
        tab.icon || 'iconify:lucide:circle'
      ),
    }));
  }

  function ensureFixedTabs() {
    const existingById = new Map(tabPages.value.map((tab) => [tab.id, tab]));
    const existingByUrl = new Map(tabPages.value.map((tab) => [tab.url, tab]));
    const internalTabs = configuredInternalTabs().map((tab) => ({
      ...tab,
      active: existingById.get(tab.id)?.active ?? existingByUrl.get(tab.url)?.active ?? tab.active,
    }));
    const internalUrls = new Set(internalTabs.map((tab) => tab.url));
    const runtimeTabs = tabPages.value
      .filter((tab) => tab.kind === 'runtime' && !internalUrls.has(tab.url))
      .map(cloneTab);
    tabPages.value = internalTabs.concat(runtimeTabs);
  }

  const openedTaskTabs = computed(() =>
    getOpenedTaskTabs(tabPages.value, openedTabIds.value, activationHistory.value)
  );

  function recordActivation(tabId: string) {
    activationHistory.value = activationHistory.value.filter((id) => id !== tabId);
    activationHistory.value.push(tabId);
  }

  function activateTabByUrl(url: string) {
    ensureFixedTabs();
    const exactMatch = tabPages.value.find((tab) => tab.url === url);
    const pathMatch =
      exactMatch ?? tabPages.value.find((tab) => tab.url.split('?')[0] === url.split('?')[0]);
    if (!pathMatch) {
      tabPages.value = tabPages.value.map((tab) => ({ ...tab, active: false }));
      return;
    }

    tabPages.value = tabPages.value.map((tab) => ({
      ...tab,
      active: tab.id === pathMatch.id,
    }));
    openedTabIds.value.add(pathMatch.id);
    recordActivation(pathMatch.id);
  }

  function closeTab(id: string) {
    const target = tabPages.value.find((tab) => tab.id === id);
    if (!target || !target.closable) return '/home';

    const wasActive = target.active;
    tabPages.value = tabPages.value.filter((tab) => tab.id !== id);
    openedTabIds.value.delete(id);
    activationHistory.value = activationHistory.value.filter((tabId) => tabId !== id);

    if (!wasActive) return null;
    const survivingIds = new Set(openedTaskTabs.value.map((tab) => tab.id));
    const previousId = choosePreviousTab(
      openedTaskTabs.value.map((tab) => tab.id),
      activationHistory.value,
      survivingIds
    );
    const fallback = openedTaskTabs.value.find((tab) => tab.id === previousId);
    if (!fallback) return '/home';
    activateTabByUrl(fallback.url);
    return fallback.url;
  }

  function closeTaskTab(id: string) {
    const target = tabPages.value.find((tab) => tab.id === id);
    if (!target || !openedTabIds.value.has(id)) return null;
    if (target.kind === 'runtime') return closeTab(id);

    const wasActive = target.active;
    openedTabIds.value.delete(id);
    activationHistory.value = activationHistory.value.filter((tabId) => tabId !== id);
    tabPages.value = tabPages.value.map((tab) => (tab.id === id ? { ...tab, active: false } : tab));
    if (!wasActive) return null;

    const survivingIds = new Set(openedTaskTabs.value.map((tab) => tab.id));
    const previousId = choosePreviousTab(
      openedTaskTabs.value.map((tab) => tab.id),
      activationHistory.value,
      survivingIds
    );
    const fallback = openedTaskTabs.value.find((tab) => tab.id === previousId);
    if (!fallback) return '/home';
    activateTabByUrl(fallback.url);
    return fallback.url;
  }

  function getActiveTab() {
    return tabPages.value.find((tab) => tab.active);
  }

  function openTab(url: string, name: string, icon?: string) {
    const existing = tabPages.value.find((tab) => tab.url === url);
    if (existing) {
      activateTabByUrl(url);
      return;
    }

    const webviewUrl = resolveWebviewUrlFromRoute(url);
    const faviconUrl = icon?.startsWith('image:') ? icon.slice(6) : '';
    tabPages.value.push({
      id: `tab-${Date.now().toString(36)}`,
      name,
      url,
      icon: icon || (webviewUrl ? iconForWebview(faviconUrl) : undefined),
      faviconUrl,
      active: false,
      closable: true,
      kind: 'runtime',
    });
    activateTabByUrl(url);
  }

  function updateTabName(tabUrl: string, newName: string) {
    const tab =
      tabPages.value.find((item) => item.url === tabUrl) ??
      tabPages.value.find((item) => item.url.startsWith(tabUrl));
    if (tab && newName) tab.name = newName;
  }

  function updateTabIcon(tabUrl: string, faviconUrl: string) {
    if (!faviconUrl) return;
    const tab =
      tabPages.value.find((item) => item.url === tabUrl) ??
      tabPages.value.find((item) => item.url.startsWith(tabUrl));
    if (tab) {
      tab.icon = iconForWebview(faviconUrl);
      tab.faviconUrl = faviconUrl;
    }
  }

  watch(() => appConfigStore.config.pageManagement, ensureFixedTabs, { deep: true });
  ensureFixedTabs();
  openedTabIds.value = initialOpenedTabIds(tabPages.value);
  activationHistory.value = tabPages.value.filter((tab) => tab.active).map((tab) => tab.id);

  return {
    sidebarVisible,
    toggleSidebar,
    setSidebarVisible,
    tabPages,
    openedTabIds,
    activationHistory,
    openedTaskTabs,
    ensureFixedTabs,
    activateTabByUrl,
    openTab,
    updateTabName,
    updateTabIcon,
    closeTab,
    closeTaskTab,
    getActiveTab,
  };
});
