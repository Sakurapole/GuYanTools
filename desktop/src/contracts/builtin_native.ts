import { BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID } from './desktop_widgets';
import { NATIVE_SCREENSHOT_PLUGIN_ID } from './native_screenshot';
import type { InstalledPluginRecord } from './plugin_host';

export const BUILTIN_NATIVE_FEATURES = {
  [BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID]: { directory: 'desktop-widgets', label: '内置桌面组件' },
  [NATIVE_SCREENSHOT_PLUGIN_ID]: { directory: 'screenshot-native', label: '内置截图' },
} as const;

export type BuiltinNativeId = keyof typeof BUILTIN_NATIVE_FEATURES;

export function isBuiltinNativeId(id: string): id is BuiltinNativeId {
  return Object.hasOwn(BUILTIN_NATIVE_FEATURES, id);
}

export function isBuiltinNativeFeature(record: InstalledPluginRecord) {
  return record.installSource.type === 'builtin' && isBuiltinNativeId(record.manifest.id);
}
