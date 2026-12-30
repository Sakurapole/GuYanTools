import { expect, it } from 'vitest';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type { NativeRuntimeState } from '@/contracts/native_runtime';
import { nativeWindowActions } from './native_window_actions';
import { NATIVE_SCREENSHOT_PLUGIN_ID } from '@/contracts/native_screenshot';

const plugin = {
  enabled: true,
  status: 'enabled',
  installSource: { type: 'local' },
  manifest: {
    id: 'guyantools.text-editor',
    trustLevel: 'trusted',
    runtime: 'native-ui',
    permissions: ['ui.native-window'],
    nativeUi: { backend: 'gpui', windows: [{ id: 'editor', role: 'tool-window' }] },
  },
  approvedPermissions: ['ui.native-window'],
} as InstalledPluginRecord;
it('offers only valid actions for each stage of a tool window', () => {
  function actions(state?: NativeRuntimeState) {
    return nativeWindowActions(
      plugin,
      state ? [{ pluginId: plugin.manifest.id, generation: 1, backend: 'gpui', state }] : []
    ).map((item) => item.action);
  }
  expect(actions()).toEqual(['show']);
  expect(actions('handshaking')).toEqual([]);
  expect(actions('visible')).toEqual(['focus', 'hide', 'close']);
  expect(actions('hidden')).toEqual(['show', 'close']);
});
it('leaves web plugins, disabled plugins and screenshot sessions alone', () => {
  for (const record of [
    { ...plugin, enabled: false },
    { ...plugin, manifest: { ...plugin.manifest, nativeUi: undefined } },
    { ...plugin, manifest: { ...plugin.manifest, id: NATIVE_SCREENSHOT_PLUGIN_ID } },
  ]) {
    expect(nativeWindowActions(record, [])).toEqual([]);
  }
});
