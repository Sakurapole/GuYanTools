<script lang="ts" setup>
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  shallowRef,
  ref,
} from 'vue';
import { isBuiltinDesktop } from '@/contracts/desktop_widgets';
import { runtimeStartupEnabled, type InstalledPluginRecord } from '@/contracts/plugin_host';
import type { NativeRuntimeHandleSummary } from '@/contracts/native_runtime';
import UiButton from '../../components/ui/UiButton.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import SettingsGroup from '../Settings/SettingsGroup.vue';
import { notifyError } from '../../composables/useInAppNotification';
import { useAppConfigStore } from '../../stores/app_config_store';
import { nativeWindowActions, runWindowAction, type PanelAction } from './native_window_actions';

const config = useAppConfigStore();
const entries = shallowRef<{ record: InstalledPluginRecord; title: string }[]>([]);
const runtimes = shallowRef<NativeRuntimeHandleSummary[]>([]);
const busy = ref(false);
const rows = computed(() =>
  entries.value.map(({ record, title }) => {
    const id = record.manifest.id;
    const runtime = runtimes.value.find((item) => item.pluginId === id);
    return {
      id,
      title,
      record,
      builtin: isBuiltinDesktop(record),
      running: !!runtime && !['crashed', 'stopped', 'disabled'].includes(runtime.state),
      actions: nativeWindowActions(record, runtimes.value),
    };
  })
);
let revision = 0;
let runtimeRevision = 0;
let connected = false;
let unsubscribe: (() => void) | undefined;
let unsubscribeWindows: (() => void) | undefined;

async function refresh() {
  const api = window.pluginHostApi;
  if (!api || !connected) return;
  const request = ++revision;
  const version = runtimeRevision;
  try {
    const [records, { desktopWidgets }, handles] = await Promise.all([
      api.listPlugins(),
      api.listContributions(),
      api.listNativeRuntimes(),
    ]);
    if (request !== revision) return;
    if (version === runtimeRevision) runtimes.value = handles;
    // Protocol v1 addresses an entire process. Group multiple windows of one plugin.
    const titles = new Map<string, string[]>();
    for (const { pluginId, contribution } of desktopWidgets ?? []) {
      if (contribution.render !== 'native') continue;
      titles.set(pluginId, [...(titles.get(pluginId) ?? []), contribution.title]);
    }
    entries.value = records
      .flatMap((record) => {
        if (isBuiltinDesktop(record)) return [{ record, title: '桌面整理与图标收纳' }];
        const labels = titles.get(record.manifest.id);
        return labels?.length ? [{ record, title: labels.join('、') }] : [];
      })
      .sort((a, b) => Number(isBuiltinDesktop(b.record)) - Number(isBuiltinDesktop(a.record)));
  } catch (error) {
    if (request === revision) notifyError(error, '读取桌面组件失败');
  }
}

function connect() {
  const api = window.pluginHostApi;
  if (connected || !api?.listNativeRuntimes) return;
  connected = true;
  unsubscribe = api.onContributionsChanged(refresh);
  unsubscribeWindows = api.onNativeRuntimesChanged((handles) => {
    runtimeRevision++;
    runtimes.value = handles;
  });
  void refresh();
}
function disconnect() {
  if (!connected) return;
  connected = false;
  revision++;
  unsubscribe?.();
  unsubscribeWindows?.();
}
onMounted(connect);
onActivated(connect);
onDeactivated(disconnect);
onBeforeUnmount(disconnect);

async function update(record: InstalledPluginRecord, action: PanelAction | 'enable' | boolean) {
  const api = window.pluginHostApi;
  if (busy.value || !api) return;
  const id = record.manifest.id;
  busy.value = true;
  try {
    if (typeof action === 'boolean') {
      const prefs: Record<string, unknown> = {
        ...config.config.plugins.items[id],
        runOnStartup: action,
      };
      delete prefs.openWindowOnStartup;
      await config.updateConfig({ plugins: { items: { [id]: prefs } } });
    } else if (action === 'enable') {
      await api.enablePlugin(id);
      await refresh();
    } else {
      await runWindowAction(api, record, action);
    }
  } catch (error) {
    notifyError(error, '桌面组件操作失败');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <SettingsGroup
    v-if="rows.length"
    title="桌面组件"
    summary="组件运行状态、窗口管理与随应用启动"
    aria-label="桌面组件"
  >
    <div class="desktop-components">
      <div v-for="row in rows" :key="row.id" class="desktop-component">
        <div class="desktop-component__title">
          <strong>{{ row.title }}</strong>
          <small v-if="!row.builtin && row.record.manifest.displayName !== row.title">{{
            row.record.manifest.displayName
          }}</small>
          <small role="status">{{
            !row.record.enabled ? '未启用' : row.running ? '运行中' : '未运行'
          }}</small>
        </div>
        <div class="desktop-component__controls">
          <UiButton v-if="row.builtin" size="sm" variant="primary" @click="$router.push('/desktop-widgets')">管理桌面组件</UiButton>
          <UiButton
            v-if="row.builtin && !row.record.enabled"
            size="sm"
            :disabled="busy"
            @click="update(row.record, 'enable')"
          >
            启用桌面组件
          </UiButton>
          <UiButton
            v-for="item in row.actions"
            :key="item.action"
            size="sm"
            variant="secondary"
            :disabled="busy"
            @click="update(row.record, item.action)"
          >
            {{ item.label }}
          </UiButton>
        </div>
        <div v-if="row.builtin && row.record.enabled" class="desktop-component__startup">
          <div>
            <strong>随应用启动桌面组件</strong>
            <small>停止组件只影响本次运行，收纳盒和布局会保留。</small>
          </div>
          <UiSwitch
            aria-label="随应用启动桌面组件"
            :disabled="busy"
            :model-value="runtimeStartupEnabled(config.config.plugins.items[row.id])"
            @update:model-value="update(row.record, $event)"
          />
        </div>
      </div>
    </div>
  </SettingsGroup>
</template>

<style lang="scss" scoped>
.desktop-components {
  min-width: 0;
}
.desktop-component {
  display: grid;
  gap: 12px;
  padding: 10px 12px;
  font-size: var(--ui-font-size-md);
  overflow-wrap: anywhere;
  & + & {
    border-top: 1px solid var(--ui-border-subtle);
  }
  small {
    display: block;
    color: var(--ui-text-secondary);
  }
  &__title,
  &__controls,
  &__startup {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  &__startup {
    justify-content: space-between;
  }
}
</style>
