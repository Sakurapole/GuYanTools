<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { useRouter } from 'vue-router';
import type { DesktopPin } from '@/contracts/desktop_widgets';
import type { NativeRuntimeHandleSummary } from '@/contracts/native_runtime';
import type { InstalledPluginRecord, PluginContributionsSummary } from '@/contracts/plugin_host';
import UiButton from '../../components/ui/UiButton.vue';
import DesktopGlyph from './DesktopGlyph.vue';
import {
  nativeWindowActions,
  runWindowAction,
  type PanelAction,
} from '../Plugins/native_window_actions';
import { panelError, useDesktopPanel } from './useDesktopPanel';
const { error, snapshot, read, apply, selected, tab } = useDesktopPanel();
const router = useRouter();
const widgets = shallowRef<PluginContributionsSummary['desktopWidgets']>([]);
const plugins = shallowRef<InstalledPluginRecord[]>([]);
const pins = shallowRef<DesktopPin[]>([]);
const handles = shallowRef<NativeRuntimeHandleSummary[]>([]);
const busy = ref(false);
const subs: (() => void)[] = [];
const api = window.pluginHostApi;
let revision = 0;
const entries = computed(() =>
  widgets.value.flatMap(({ pluginId, pluginName, contribution }) => {
    const plugin = plugins.value.find((record) => record.manifest.id === pluginId);
    if (!plugin) return [];
    const pinned = pins.value.some(
      (p) => p.pluginId === pluginId && p.widgetId === contribution.id
    );
    const actions =
      contribution.render === 'native' ? nativeWindowActions(plugin, handles.value) : [];
    const placed =
      snapshot.value?.cards.filter(
        (r) => r.card.plugin?.key === pluginId + '/' + contribution.id && r.extension?.available
      ) ?? [];
    return [{ pluginId, pluginName, contribution, plugin, pinned, actions, placed }];
  })
);
async function refresh() {
  if (!api) return;
  const request = ++revision;
  try {
    const [records, all, windows, installed] = await Promise.all([
      api.listPlugins(),
      api.listContributions(),
      api.listNativeRuntimes(),
      api.desktopPins({ op: 'list' }),
    ]);
    if (request !== revision) return;
    plugins.value = records;
    widgets.value = all.desktopWidgets;
    handles.value = windows;
    pins.value = installed;
  } catch (e) {
    if (request === revision) error.value = panelError(e);
  }
}
async function addCard(key: string) {
  if (!snapshot.value) await read(true);
  if (snapshot.value && (await apply({ key: 'add-extension', text: key }))) tab.value = 'cards';
}
async function toggle(pluginId: string, widgetId: string, pinned: boolean) {
  if (!api || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    if (!pinned && !snapshot.value) await read(true);
    if (pinned || snapshot.value)
      pins.value = await api.desktopPins({ op: pinned ? 'remove' : 'add', pluginId, widgetId });
  } catch (e) {
    error.value = panelError(e);
  } finally {
    busy.value = false;
  }
}
async function control(plugin: InstalledPluginRecord, action: PanelAction) {
  if (!api || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    await runWindowAction(api, plugin, action);
  } catch (e) {
    error.value = panelError(e);
  } finally {
    busy.value = false;
  }
}
onMounted(() => {
  if (!api) return;
  subs.push(
    api.onContributionsChanged(refresh),
    api.onDesktopPinsChanged(refresh),
    api.onNativeRuntimesChanged((next) => {
      handles.value = next;
    })
  );
  void refresh();
});
onBeforeUnmount(() => {
  revision++;
  for (const dispose of subs) dispose();
});
</script>
<template>
  <div class="dw-section">
    <div class="dw-subhead">
      <div>
        <h2>扩展组件</h2>
        <p>通过插件页单独安装和启用。原生卡片沿用桌面外观，Web 组件可固定，独立窗口由插件管理。</p>
      </div>
      <div class="dw-tools">
        <UiButton
          variant="ghost"
          @click="router.push({ path: '/plugins/docs', query: { doc: 'desktop-widgets' } })"
          >开发桌面组件</UiButton
        >
        <UiButton @click="router.push('/plugins')">管理插件</UiButton>
      </div>
    </div>
    <p v-if="snapshot && !snapshot.showing" class="dw-notice warn">
      桌面组件当前隐藏。打开“显示组件”后会恢复已固定的 Web 组件。
    </p>
    <div class="dw-empty" v-if="!entries.length">
      <DesktopGlyph name="extension" :size="40" />
      <h3>暂无已启用的桌面扩展</h3>
      <p>在插件页添加包含桌面组件的插件，确认权限并启用后即可使用。</p>
    </div>
    <div
      v-for="entry in entries"
      :key="entry.pluginId + '/' + entry.contribution.id"
      class="dw-row"
    >
      <div>
        <strong>{{ entry.contribution.title }}</strong>
        <small
          >{{ entry.pluginName === entry.contribution.title ? '' : entry.pluginName + ' · ' }}
          {{
            entry.contribution.render === 'native'
              ? '原生窗口'
              : entry.contribution.render === 'card'
                ? '共享原生卡片'
                : entry.contribution.render === 'remote'
                  ? 'Web · Remote UI'
                  : 'Web · 声明式'
          }}</small
        >
        <p v-if="entry.contribution.description">{{ entry.contribution.description }}</p>
      </div>
      <div class="dw-tools" v-if="entry.contribution.render === 'native'">
        <UiButton
          v-for="action in entry.actions"
          :key="action.action"
          size="sm"
          :disabled="busy"
          @click="control(entry.plugin, action.action)"
          >{{ action.label }}</UiButton
        >
      </div>
      <div v-else-if="entry.contribution.render === 'card'" class="dw-tools">
        <UiButton
          v-if="entry.placed.length"
          size="sm"
          @click="
            selected = entry.placed[0].card.id;
            tab = 'cards';
          "
          >管理已添加的 {{ entry.placed.length }} 张</UiButton
        >
        <UiButton
          :disabled="busy || !!snapshot?.readOnly"
          size="sm"
          variant="primary"
          @click="addCard(entry.pluginId + '/' + entry.contribution.id)"
          >添加到桌面</UiButton
        >
      </div>
      <UiButton
        v-else
        :variant="entry.pinned ? 'secondary' : 'primary'"
        size="sm"
        :disabled="busy"
        @click="toggle(entry.pluginId, entry.contribution.id, entry.pinned)"
        >{{ entry.pinned ? '从桌面移除' : '固定到桌面' }}</UiButton
      >
    </div>
  </div>
</template>
