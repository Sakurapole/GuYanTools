export interface RouteViewLike {
  path: string;
  meta?: Record<string, unknown>;
}

/**
 * Resolve a stable component shell key for `<router-view>`.
 * Routes that share a persistent in-page layout (e.g. `/components/:componentId?`)
 * declare `meta.viewKey` so switching sub-items updates only inner content instead of
 * unmounting the whole page and replaying the app-level page transition.
 */
export function resolveRouteViewKey(route: RouteViewLike): string {
  const viewKey = route.meta?.viewKey;
  return typeof viewKey === 'string' && viewKey.trim() ? viewKey.trim() : route.path;
}
