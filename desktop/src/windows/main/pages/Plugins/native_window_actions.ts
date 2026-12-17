import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type { NativeRuntimeHandleSummary, NativeWindowAction } from '@/contracts/native_runtime';
import { NATIVE_SCREENSHOT_PLUGIN_ID } from '@/contracts/native_screenshot';

export function nativeWindowActions(
  plugin: InstalledPluginRecord,
  runtimes: NativeRuntimeHandleSummary[]
): { label: string; action: NativeWindowAction }[] {
  const { id, nativeUi } = plugin.manifest;
  if (
    !nativeUi ||
    id === NATIVE_SCREENSHOT_PLUGIN_ID ||
    plugin.installSource.type !== 'builtin' ||
    !plugin.enabled ||
    plugin.status !== 'enabled'
  )
    return [];
  const runtime = runtimes.find((item) => item.pluginId === id);
  if (!runtime) return [{ label: '打开应用', action: 'show' }];
  if (!['visible', 'hidden', 'ready'].includes(runtime.state)) return [];
  if (runtime.state === 'hidden')
    return [
      { label: '显示窗口', action: 'show' },
      { label: '关闭', action: 'close' },
    ];
  return [
    { label: '切换到窗口', action: 'focus' },
    { label: '隐藏', action: 'hide' },
    { label: '关闭', action: 'close' },
  ];
}
