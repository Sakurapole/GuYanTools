import type { PluginThemeDescriptor } from '@/contracts/plugin_host';
import { DEFAULT_APP_MOTION_PREFERENCE, type AppAppearanceConfig, type AppTheme } from '@/contracts/app_config';
import type { NativeRuntimeThemeDescriptor } from '@/contracts/native_runtime';

export const PLUGIN_UI_TOKENS_VERSION = '1.0.0';

export function toPluginThemeDescriptor(theme: AppTheme): PluginThemeDescriptor {
  return {
    mode: theme,
    tokensVersion: PLUGIN_UI_TOKENS_VERSION,
    tokenSnapshotId: `@guyantools/ui-core@${PLUGIN_UI_TOKENS_VERSION}`,
  };
}

export function toNativePluginThemeDescriptor(
  appearance: Pick<AppAppearanceConfig, 'theme' | 'surfaceMode'> &
    Partial<Pick<AppAppearanceConfig, 'motionPreference'>>
): NativeRuntimeThemeDescriptor {
  return {
    ...toPluginThemeDescriptor(appearance.theme),
    surfaceMode: appearance.surfaceMode,
    motionPreference: appearance.motionPreference ?? DEFAULT_APP_MOTION_PREFERENCE,
  };
}

export function isPluginThemeDescriptor(value: unknown): value is PluginThemeDescriptor {
  if (!value || typeof value !== 'object') return false;
  const input = value as Partial<PluginThemeDescriptor>;
  return (
    (input.mode === 'light' || input.mode === 'dark') &&
    typeof input.tokensVersion === 'string' &&
    input.tokensVersion.length > 0
  );
}
