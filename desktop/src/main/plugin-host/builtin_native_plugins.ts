import type { PluginManifest } from '@/contracts/plugin_host';
import { NATIVE_SCREENSHOT_PLUGIN_ID } from '@/contracts/native_screenshot';

export const BUILTIN_NATIVE_PLUGIN_IDS = [NATIVE_SCREENSHOT_PLUGIN_ID] as const;

export function isAllowedBuiltinNativeManifest(manifest: PluginManifest): boolean {
  return (
    manifest.id === NATIVE_SCREENSHOT_PLUGIN_ID &&
    manifest.runtime === 'native-ui' &&
    manifest.trustLevel === 'trusted' &&
    manifest.nativeUi?.backend === 'slint'
  );
}
