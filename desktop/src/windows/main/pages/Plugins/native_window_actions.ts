import {
  supportsStandaloneWindow,
  type InstalledPluginRecord,
  type PluginHostApi,
} from '@/contracts/plugin_host';
import { isBuiltinDesktop } from '@/contracts/desktop_widgets';
import type { NativeRuntimeHandleSummary, NativeWindowAction } from '@/contracts/native_runtime';
import { NATIVE_SCREENSHOT_PLUGIN_ID } from '@/contracts/native_screenshot';

export type PanelAction = NativeWindowAction | 'open' | 'toggle' | 'refresh' | 'stop';

export async function runWindowAction(
  api: PluginHostApi,
  plugin: InstalledPluginRecord,
  action: PanelAction
) {
  const id = plugin.manifest.id;
  if (action === 'stop' || action === 'open' || action === 'toggle' || action === 'refresh') {
    if (!isBuiltinDesktop(plugin)) throw new Error('桌面组件来源已改变');
    if (action === 'stop') return api.stopNativeRuntime(id);
    const { accepted } = await api.executePluginCommand(id, id + '.' + action);
    if (!accepted) throw new Error('桌面组件未接受此操作');
    return;
  }
  await api.controlNativeWindow(id, action);
}

export function nativeWindowActions(
  plugin: InstalledPluginRecord,
  runtimes: NativeRuntimeHandleSummary[]
): { label: string; action: PanelAction }[] {
  const { id, nativeUi } = plugin.manifest;
  if (
    !nativeUi ||
    !supportsStandaloneWindow(plugin) ||
    id === NATIVE_SCREENSHOT_PLUGIN_ID ||
    !plugin.enabled ||
    plugin.status !== 'enabled'
  )
    return [];
  const runtime = runtimes.find((item) => item.pluginId === id);
  if (isBuiltinDesktop(plugin)) {
    const open = { label: '打开桌面组件设置', action: 'open' as const };
    if (!runtime || ['stopped', 'crashed'].includes(runtime.state)) return [open];
    if (!['visible', 'hidden', 'ready'].includes(runtime.state)) return [];
    return [
      open,
      { label: '刷新桌面', action: 'refresh' },
      { label: '显示或隐藏', action: 'toggle' },
      { label: '停止桌面组件', action: 'stop' },
    ];
  }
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
