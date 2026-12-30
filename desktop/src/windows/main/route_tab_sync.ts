export interface RouteTabLike {
  fullPath: string;
  meta: Record<string, unknown>;
}

export interface PageTabSync {
  openTab: (url: string, name: string, icon?: string) => void;
  activateTabByUrl: (url: string) => void;
}

export function syncRouteToPageTabs(route: RouteTabLike, barStore: PageTabSync): void {
  const pluginId = route.meta.pluginId;
  const pageId = route.meta.pageId;
  const path = route.fullPath.split('?')[0];
  const isPluginRoute =
    (typeof pluginId === 'string' && typeof pageId === 'string') ||
    path.startsWith('/plugins/runtime/') ||
    path === '/plugins/logs';
  if (isPluginRoute) {
    const title = typeof route.meta.title === 'string' ? route.meta.title : '插件页面';
    const icon =
      typeof route.meta.icon === 'string' ? route.meta.icon : 'iconify:lucide:puzzle';
    barStore.openTab(route.fullPath, title, icon);
    return;
  }
  barStore.activateTabByUrl(route.fullPath);
}
