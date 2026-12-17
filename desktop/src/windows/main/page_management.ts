import type {
  AppPageCustomization as PageCustomization,
  AppPageManagementConfig as PageManagementConfig,
} from '@/contracts/app_config';

export type { PageCustomization, PageManagementConfig };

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
