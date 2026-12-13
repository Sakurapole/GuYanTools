<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import type { HostOverlayState, HostOverlayTaskSnapshot } from '@/contracts/host_overlay';
import TaskManagerPanel from './components/TaskManagerPanel.vue';
import TaskSwitcher from './components/taskswitcher/TaskSwitcher.vue';
import GlobalContextMenu from './components/ui/GlobalContextMenu.vue';
import PluginAppMenu from './components/topbar/PluginAppMenu.vue';
import { useBarStore } from './stores/bar_store';
import { useAppConfigStore } from './stores/app_config_store';
import type { CSSProperties } from 'vue';

const barStore = useBarStore();
const appConfigStore = useAppConfigStore();
const overlayState = ref<HostOverlayState | null>(null);
const taskSnapshot = ref<HostOverlayTaskSnapshot | null>(null);
const removeStateListener = ref<(() => void) | null>(null);
const panelStyle = ref<CSSProperties>({});
const menuPosition = ref({ x: 0, y: 0 });

function applyState(state: HostOverlayState | null) {
  overlayState.value = state;
  if (state?.kind === 'task-switcher') {
    taskSnapshot.value = state.taskSnapshot;
    barStore.tabPages = state.taskSnapshot.tabPages;
    barStore.openedTabIds = new Set(state.taskSnapshot.openedTabIds);
    barStore.activationHistory = [...state.taskSnapshot.activationHistory];
    appConfigStore.applyLocalAppearanceConfig({ theme: state.taskSnapshot.theme });
  } else if (state?.kind === 'task-manager') {
    panelStyle.value = state.panelStyle;
  } else if (state?.kind === 'plugin-app-menu') {
    menuPosition.value = state.position;
  }
}

function closeTaskManager() {
  overlayState.value = null;
  void window.hostOverlayApi?.finish();
}

async function handleTaskSwitcherAction(action: import('@/contracts/host_overlay').HostOverlayAction) {
  try {
    await window.hostOverlayApi?.dispatch(action);
  } finally {
    await window.hostOverlayApi?.finish();
  }
}

onMounted(async () => {
  removeStateListener.value = window.hostOverlayApi?.onState(applyState) ?? null;
  const initial = await window.hostOverlayApi?.ready();
  applyState(initial ?? null);
});

onBeforeUnmount(() => {
  removeStateListener.value?.();
});
</script>

<template>
  <div class="host-overlay-root" :class="{ 'host-overlay-root--active': overlayState }">
    <TaskSwitcher
      v-if="overlayState?.kind === 'task-switcher'"
      :overlay-controlled="true"
      :hide-trigger="true"
      :overlay-open="true"
      :overlay-snapshot="taskSnapshot"
      @action="handleTaskSwitcherAction"
      @close="window.hostOverlayApi?.finish()"
    />
    <PluginAppMenu
      v-else-if="overlayState?.kind === 'plugin-app-menu'"
      :host-overlay="true"
      :overlay-open="true"
      :hide-trigger="true"
      :overlay-position="menuPosition"
      @close-host-overlay="window.hostOverlayApi?.finish()"
    />
    <template v-else-if="overlayState?.kind === 'task-manager'">
      <div class="task-manager-backdrop" aria-hidden="true" @pointerdown="closeTaskManager" />
      <Transition name="task-manager-panel">
        <TaskManagerPanel :panel-style="panelStyle" @close="closeTaskManager" />
      </Transition>
    </template>
    <GlobalContextMenu />
  </div>
</template>

<style lang="scss">
@use './assets/foundation.scss';
@use './assets/theme.scss';
@use './components/taskswitcher/task_switcher.scss';
@use './components/topbar/topbar.scss';
@import '@guyantools/ui-core/tokens.css';

html,
body,
#host-overlay,
.host-overlay-root {
  width: 100%;
  height: 100%;
  margin: 0;
  overflow: hidden;
  background: transparent !important;
}

.host-overlay-root {
  pointer-events: none;
}

.host-overlay-root--active {
  pointer-events: auto;
}
</style>
