<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { CSSProperties } from 'vue';
import type { HostOverlayState, HostOverlayTaskSnapshot } from '@/contracts/host_overlay';
import TaskManagerPanel from './components/TaskManagerPanel.vue';
import TaskSwitcher from './components/taskswitcher/TaskSwitcher.vue';
import TaskSwitcherParticleCanvas from './components/taskswitcher/TaskSwitcherParticleCanvas.vue';
import {
  readTaskSwitcherMode,
  type TaskSwitcherMode,
} from './components/taskswitcher/task_switcher_mode';
import type { TaskSwitcherParticlePhase } from './components/taskswitcher/task_switcher_particles';
import {
  getHostOverlayTransitionDuration,
  getHostOverlayTransitionName,
} from './components/taskswitcher/task_switcher_transition';
import GlobalContextMenu from './components/ui/GlobalContextMenu.vue';
import PluginAppMenu from './components/topbar/PluginAppMenu.vue';
import { useBarStore } from './stores/bar_store';
import { useAppConfigStore } from './stores/app_config_store';

const barStore = useBarStore();
const appConfigStore = useAppConfigStore();
const overlayState = ref<HostOverlayState | null>(null);
const isClosing = ref(false);
const taskSnapshot = ref<HostOverlayTaskSnapshot | null>(null);
const switcherMode = ref<TaskSwitcherMode>(readTaskSwitcherMode());
const prefersReducedMotion = ref(false);
const removeStateListener = ref<(() => void) | null>(null);
const panelStyle = ref<CSSProperties>({});
const menuPosition = ref({ x: 0, y: 0 });

let motionMediaQuery: MediaQueryList | null = null;

const isTaskSwitcherOverlay = computed(() => overlayState.value?.kind === 'task-switcher');
const overlayTheme = computed(
  () => overlayState.value?.appearance.theme ?? appConfigStore.config.appearance.theme
);
const particlePhase = computed<TaskSwitcherParticlePhase>(() => {
  if (!isTaskSwitcherOverlay.value) return 'idle';
  return isClosing.value ? 'leaving' : 'entering';
});
const overlayTransitionName = computed(() =>
  getHostOverlayTransitionName(overlayState.value?.kind)
);
const overlayTransitionDuration = computed(() =>
  getHostOverlayTransitionDuration(overlayState.value?.kind, prefersReducedMotion.value)
);

function syncReducedMotionPreference(event?: MediaQueryListEvent) {
  prefersReducedMotion.value = event ? event.matches : Boolean(motionMediaQuery?.matches);
}

function applyState(state: HostOverlayState | null) {
  if (!state) {
    overlayState.value = null;
    isClosing.value = false;
    return;
  }

  const kindChanged = overlayState.value?.kind !== state.kind;
  if (kindChanged) isClosing.value = false;
  overlayState.value = state;
  appConfigStore.applyLocalAppearanceConfig(state.appearance);
  if (state.kind === 'task-switcher') {
    if (kindChanged) {
      switcherMode.value = readTaskSwitcherMode();
    }
    taskSnapshot.value = state.taskSnapshot;
    barStore.tabPages = state.taskSnapshot.tabPages;
    barStore.openedTabIds = new Set(state.taskSnapshot.openedTabIds);
    barStore.activationHistory = [...state.taskSnapshot.activationHistory];
  } else if (state.kind === 'task-manager') {
    panelStyle.value = state.panelStyle;
  } else if (state.kind === 'plugin-app-menu') {
    menuPosition.value = state.position;
  }
}

function finishHostOverlay() {
  if (!overlayState.value || isClosing.value) return;
  isClosing.value = true;
}

async function completeHostOverlayFinish() {
  if (!isClosing.value) return;
  await window.hostOverlayApi?.finish();
}

async function handleTaskSwitcherAction(
  action: import('@/contracts/host_overlay').HostOverlayAction
) {
  try {
    await window.hostOverlayApi?.dispatch(action);
  } finally {
    if (action.type === 'activate-tab') finishHostOverlay();
  }
}

onMounted(async () => {
  motionMediaQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  syncReducedMotionPreference();
  motionMediaQuery?.addEventListener?.('change', syncReducedMotionPreference);

  removeStateListener.value = window.hostOverlayApi?.onState(applyState) ?? null;
  const initial = await window.hostOverlayApi?.ready();
  applyState(initial ?? null);
});

onBeforeUnmount(() => {
  motionMediaQuery?.removeEventListener?.('change', syncReducedMotionPreference);
  removeStateListener.value?.();
});
</script>

<template>
  <div
    class="host-overlay-root"
    :class="{
      'host-overlay-root--active': overlayState && !isClosing,
      'host-overlay-root--closing': overlayState && isClosing,
    }"
  >
    <TaskSwitcherParticleCanvas
      v-if="isTaskSwitcherOverlay"
      :phase="particlePhase"
      :mode="switcherMode"
      :theme="overlayTheme"
    />
    <Transition
      :name="overlayTransitionName"
      :duration="overlayTransitionDuration"
      appear
      @after-leave="completeHostOverlayFinish"
    >
      <div
        v-if="overlayState && !isClosing"
        class="host-overlay-content"
        :class="`host-overlay-content--${overlayState.kind}`"
      >
        <TaskSwitcher
          v-if="overlayState.kind === 'task-switcher'"
          :overlay-controlled="true"
          :host-overlay="true"
          :hide-trigger="true"
          :overlay-open="true"
          :overlay-snapshot="taskSnapshot"
          @action="handleTaskSwitcherAction"
          @mode-change="switcherMode = $event"
          @close="finishHostOverlay"
        />
        <PluginAppMenu
          v-else-if="overlayState.kind === 'plugin-app-menu'"
          :host-overlay="true"
          :overlay-open="true"
          :hide-trigger="true"
          :overlay-position="menuPosition"
          @close-host-overlay="finishHostOverlay"
        />
        <template v-else-if="overlayState.kind === 'task-manager'">
          <div class="task-manager-backdrop" aria-hidden="true" @pointerdown="finishHostOverlay" />
          <TaskManagerPanel :panel-style="panelStyle" @close="finishHostOverlay" />
        </template>
      </div>
    </Transition>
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

.host-overlay-root--closing {
  pointer-events: none;
}

.host-overlay-content {
  width: 100%;
  height: 100%;
}

.host-overlay-fade-enter-active,
.host-overlay-fade-leave-active {
  transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.host-overlay-fade-enter-from,
.host-overlay-fade-leave-to {
  opacity: 0;
}

.host-overlay-fade-enter-to,
.host-overlay-fade-leave-from {
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .host-overlay-fade-enter-active,
  .host-overlay-fade-leave-active {
    transition-duration: 0.01ms;
  }
}
</style>
