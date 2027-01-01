import type {
  AppPageCustomization as PageCustomization,
  AppPageManagementConfig as PageManagementConfig,
} from '@/contracts/app_config';

export type { PageCustomization, PageManagementConfig };

export function getPageCardRadiusStyle(routePath: string, config: PageManagementConfig) {
  const radius = config.pages[routePath]?.cardRadius;
  if (radius == null) return undefined;

  // The board token is resolved at :root before it is inherited by the page.
  const value = `${radius}px`;
  return { '--ui-layout-card-radius': value, '--ui-card-board-radius': value };
}

export function getPageIcon(
  routePath: string,
  config: PageManagementConfig,
  fallback: string
): string {
  const icon = config.pages[routePath]?.icon;
  return typeof icon === 'string' && icon.trim() ? icon.trim() : fallback;
}

export function getPageKeepAlive(
  routePath: string,
  config: PageManagementConfig,
  fallback: boolean
): boolean {
  const keepAlive = config.pages[routePath]?.keepAlive;
  return typeof keepAlive === 'boolean' ? keepAlive : fallback;
}
