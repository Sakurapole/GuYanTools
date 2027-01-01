<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { BackgroundConfirmPayload } from '@/contracts/background';
import { resolveThemeBackground, withThemeBackground } from '@/contracts/background';
import { isAppMotionReduced } from '@/windows/app_motion';
import { useContextMenu, type ContextMenuItem } from '@/windows/main/composables/useContextMenu';
import IconRenderer from '@/windows/main/components/ui/IconRenderer.vue';
import UiIconButton from '@/windows/main/components/ui/UiIconButton.vue';
import UiPersonalizationConfig from '@/windows/main/components/ui/UiPersonalizationConfig.vue';
import UiScrollbar from '@/windows/main/components/ui/UiScrollbar.vue';
import EditIcon from '@/windows/main/components/svgs/icons/EditIcon.vue';
import { captureMissingPageSnapshot, getSnapshot } from '@/windows/main/composables/useTabSnapshot';
import { useAppConfigStore } from '@/windows/main/stores/app_config_store';
import type { AppTabDefinition } from '@/windows/main/stores/bar_store';
import { useBarStore } from '@/windows/main/stores/bar_store';
import {
  clearTaskSwitcherBackground,
  getTaskSwitcherBackgroundTarget,
  readTaskSwitcherBackgrounds,
  writeTaskSwitcherBackground,
  type CustomizableTaskSwitcherMode,
} from './task_switcher_background';
import {
  getNextTaskSwitcherMode,
  readTaskSwitcherMode,
  writeTaskSwitcherMode,
  type TaskSwitcherMode,
} from './task_switcher_mode';
import {
  isTaskSwitcherMounted,
  getTaskCardMove,
  runAfterTaskSwitcherClose,
  TASK_SWITCHER_ENTER_MS,
  TASK_SWITCHER_TRANSITION_MS,
} from './task_switcher_transition';
import TaskSwitcherParticleCanvas from './TaskSwitcherParticleCanvas.vue';
import { getTaskSwitcherScrollTop } from './task_switcher_scroll';
import { shouldStartHorizontalTaskDrag } from './task_switcher_drag';
import type { HostOverlayAction, HostOverlayTaskSnapshot } from '@/contracts/host_overlay';

interface ScrollbarHandle {
  scrollBy(options: ScrollToOptions): Promise<void>;
  scrollTo(options: ScrollToOptions): Promise<void>;
  viewportRef: HTMLElement | null;
}

interface HorizontalDragState {
  pointerId: number;
  startX: number;
  startScrollLeft: number;
}

const props = withDefaults(
  defineProps<{
    overlayControlled?: boolean;
    overlayOpen?: boolean;
    overlaySnapshot?: HostOverlayTaskSnapshot | null;
    hideTrigger?: boolean;
    hostOverlay?: boolean;
    hostOverlayOpen?: boolean;
  }>(),
  {
    overlayControlled: false,
    overlayOpen: false,
    overlaySnapshot: null,
    hideTrigger: false,
    hostOverlay: false,
    hostOverlayOpen: false,
  }
);
const router = props.overlayControlled ? null : useRouter();
const emit = defineEmits<{
  close: [];
  action: [action: HostOverlayAction];
  openHostOverlay: [];
  modeChange: [mode: TaskSwitcherMode];
}>();
const barStore = useBarStore();
const appConfigStore = useAppConfigStore();
const contextMenu = useContextMenu();
const open = ref(false);
const entering = ref(false);
const closing = ref(false);
const rendered = ref(false);
const modeSwitching = ref(false);
const mode = ref<TaskSwitcherMode>(readTaskSwitcherMode());
const backgroundConfigs = ref(readTaskSwitcherBackgrounds());
const backgroundPickerVisible = ref(false);
const backgroundTargetMode = ref<CustomizableTaskSwitcherMode>('grid');
const surfaceRef = ref<HTMLElement | null>(null);
const horizontalScrollbarRef = ref<ScrollbarHandle | null>(null);
const stageManagerScrollbarRef = ref<ScrollbarHandle | null>(null);
const horizontalDrag = ref<HorizontalDragState | null>(null);
const suppressNextCardClick = ref(false);
const showStageManagerEntries = ref(false);
let transitionTimer: number | undefined;
let enteringTimer: number | undefined;
let modeSwitchTimer: number | undefined;
let opening = false;

const entryPages = computed(() =>
  (props.overlaySnapshot?.tabPages ?? barStore.tabPages).filter((tab) => tab.kind === 'internal')
);
const taskTabs = computed(() => props.overlaySnapshot?.openedTaskTabs ?? barStore.openedTaskTabs);
const activeTaskIndex = computed(() => taskTabs.value.findIndex((tab) => tab.active));
const isStageManager = computed(() => mode.value === 'stage-manager');
const customizableMode = computed<CustomizableTaskSwitcherMode | null>(() =>
  mode.value === 'stage-manager' ? null : mode.value
);
const displayedBackground = computed(() => {
  if (!customizableMode.value) return null;
  const background = backgroundConfigs.value[customizableMode.value];
  if (!background) return null;
  return resolveThemeBackground(background, appConfigStore.config.appearance.theme);
});
const editorBackground = computed(() => {
  const background = backgroundConfigs.value[backgroundTargetMode.value];
  return background
    ? resolveThemeBackground(background, appConfigStore.config.appearance.theme)
    : {
        type: 'color' as const,
        color: 'var(--ui-surface-bg)',
        image: '',
        video: '',
        backgroundStyle: {},
      };
});
const backgroundLayerStyle = computed(() => {
  const background = displayedBackground.value;
  if (!background) return {};
  const style: Record<string, string> = {
    opacity: String(background.backgroundStyle.opacity ?? 1),
  };
  if (background.type === 'color' && background.color) style.background = background.color;
  if (background.type === 'image' && background.image) {
    style.backgroundImage = `url("${background.image}")`;
    style.backgroundSize = background.backgroundStyle.backgroundSize || 'cover';
    style.backgroundPosition = background.backgroundStyle.backgroundPosition || 'center';
    style.backgroundRepeat = background.backgroundStyle.backgroundRepeat || 'no-repeat';
  }
  const blur = background.backgroundStyle.blur ?? 0;
  if (blur > 0) style.filter = `blur(${blur}px)`;
  return style;
});
const modeLabels: Record<TaskSwitcherMode, string> = {
  grid: '网格排列',
  horizontal: '横向排列',
  'stage-manager': '台前调度',
};
const nextModeLabel = computed(() => modeLabels[getNextTaskSwitcherMode(mode.value)]);
const switcherMounted = computed(() => isTaskSwitcherMounted(rendered.value));

function openBackgroundPicker() {
  const targetMode = getTaskSwitcherBackgroundTarget(mode.value);
  if (!targetMode) return;
  showBackgroundPickerFor(targetMode);
}

function showBackgroundPickerFor(targetMode: CustomizableTaskSwitcherMode) {
  backgroundTargetMode.value = targetMode;
  backgroundPickerVisible.value = true;
}

async function toggle() {
  if (props.hostOverlay) {
    emit('openHostOverlay');
    return;
  }
  if (props.overlayControlled) {
    if (open.value) close();
    else openFromHost();
    return;
  }
  if (open.value) {
    close();
    return;
  }
  if (opening || closing.value || !router) return;

  opening = true;
  const current = router.currentRoute.value;
  await captureMissingPageSnapshot(
    current.fullPath,
    () => opening && router.currentRoute.value.fullPath === current.fullPath
  );
  if (!opening) return;
  opening = false;

  window.clearTimeout(transitionTimer);
  window.clearTimeout(enteringTimer);
  showStageManagerEntries.value = false;
  closing.value = false;
  entering.value = true;
  rendered.value = true;
  window.requestAnimationFrame(() => {
    if (rendered.value) open.value = true;
  });
  enteringTimer = window.setTimeout(() => {
    entering.value = false;
  }, TASK_SWITCHER_ENTER_MS);
}

function openFromHost() {
  if (opening || closing.value) return;
  closing.value = false;
  rendered.value = true;
  if (props.overlayControlled) {
    open.value = true;
    return;
  }
  window.clearTimeout(enteringTimer);
  entering.value = true;
  window.requestAnimationFrame(() => {
    open.value = true;
  });
  enteringTimer = window.setTimeout(() => {
    entering.value = false;
  }, TASK_SWITCHER_ENTER_MS);
}

function close(afterClosed?: () => void) {
  if (!rendered.value || closing.value) return;
  backgroundPickerVisible.value = false;
  contextMenu.close();

  if (props.overlayControlled) {
    emit('close');
    runAfterTaskSwitcherClose(afterClosed);
    return;
  }

  window.clearTimeout(enteringTimer);
  entering.value = false;
  open.value = false;
  closing.value = true;
  window.clearTimeout(transitionTimer);
  transitionTimer = window.setTimeout(() => {
    closing.value = false;
    rendered.value = false;
    runAfterTaskSwitcherClose(afterClosed);
  }, TASK_SWITCHER_TRANSITION_MS);
}

function cycleMode() {
  const previousRects = captureTaskCardRects();
  mode.value = getNextTaskSwitcherMode(mode.value);
  writeTaskSwitcherMode(mode.value);
  emit('modeChange', mode.value);
  modeSwitching.value = true;
  void nextTick(() => animateTaskCardMoves(previousRects));
  if (mode.value === 'stage-manager') scheduleStageManagerActiveScroll();
  window.clearTimeout(modeSwitchTimer);
  modeSwitchTimer = window.setTimeout(() => {
    modeSwitching.value = false;
  }, 340);
}

function syncStageManagerPerspective() {
  const viewport = stageManagerScrollbarRef.value?.viewportRef;
  if (!viewport) return;
  surfaceRef.value?.style.setProperty('--task-rail-scroll-top', `${viewport.scrollTop}px`);
}

function keepRailPointerTarget(event: PointerEvent) {
  const target = event.currentTarget as HTMLElement;
  const page = target.closest<HTMLElement>('.task-switcher__rail-page');
  if (!page) return;

  // Only extend the hit area along the point's path. The visible face always returns
  // to its layout box, irrespective of where the pointer entered or interrupted a turn.
  const { left, top } = page.getBoundingClientRect();
  let x = event.clientX - left;
  let y = event.clientY - top;
  for (
    let box: Element | null = target;
    box instanceof HTMLElement && box !== page;
    box = box.offsetParent
  ) {
    x -= box.offsetLeft + box.clientLeft;
    y -= box.offsetTop + box.clientTop;
  }
  // Allow a few pixels for pointer jitter at the edge of a closing or opening card.
  const tolerance = 6;
  const inset = [
    Math.min(y, event.offsetY),
    target.clientWidth - Math.max(x, event.offsetX),
    target.clientHeight - Math.max(y, event.offsetY),
    Math.min(x, event.offsetX),
  ];
  target.style.setProperty(
    '--task-hit-inset',
    inset.map((edge) => `${edge - tolerance}px`).join(' ')
  );
}

function scheduleStageManagerActiveScroll() {
  if (!open.value || mode.value !== 'stage-manager' || showStageManagerEntries.value) return;
  void nextTick(() => {
    window.requestAnimationFrame(() => {
      const viewport = stageManagerScrollbarRef.value?.viewportRef;
      const activeTabId = taskTabs.value.find((tab) => tab.active)?.id;
      const activeCard = Array.from(
        surfaceRef.value?.querySelectorAll<HTMLElement>('[data-task-tab-id]') ?? []
      ).find((card) => card.dataset.taskTabId === activeTabId);
      if (!viewport || !activeCard?.offsetParent) return;
      // Projected bounds change while scrolling. Use the layout box and its edge clearance.
      const pageStyle = getComputedStyle(activeCard.offsetParent);
      const nextScrollTop = getTaskSwitcherScrollTop({
        cardTop: activeCard.offsetTop - parseFloat(pageStyle.paddingTop),
        cardBottom:
          activeCard.offsetTop + activeCard.offsetHeight + parseFloat(pageStyle.paddingBottom),
        viewportTop: viewport.scrollTop,
        viewportBottom: viewport.scrollTop + viewport.clientHeight,
        scrollTop: viewport.scrollTop,
      });
      if (nextScrollTop !== viewport.scrollTop) {
        void stageManagerScrollbarRef.value?.scrollTo({
          top: nextScrollTop,
          behavior: isAppMotionReduced() ? 'instant' : 'smooth',
        });
      }
    });
  });
}

function captureTaskCardRects(): Map<string, DOMRect> {
  const cards = surfaceRef.value?.querySelectorAll<HTMLElement>('[data-task-tab-id]') ?? [];
  return new Map(
    Array.from(cards, (card) => [
      card.dataset.taskTabId || '',
      card.getBoundingClientRect(),
    ]).filter(([id]) => Boolean(id))
  );
}

function animateTaskCardMoves(previousRects: Map<string, DOMRect>) {
  if (isAppMotionReduced()) {
    modeSwitching.value = false;
    return;
  }

  const cards = surfaceRef.value?.querySelectorAll<HTMLElement>('[data-task-tab-id]') ?? [];
  cards.forEach((card) => {
    const previous = previousRects.get(card.dataset.taskTabId || '');
    if (!previous) return;
    const move = getTaskCardMove(previous, card.getBoundingClientRect());
    if (Math.abs(move.x) < 1 && Math.abs(move.y) < 1 && Math.abs(move.scaleX - 1) < 0.01) return;
    const targetTransform = getComputedStyle(card).transform;
    card.animate(
      [
        {
          transform: `translate(${move.x}px, ${move.y}px) scale(${move.scaleX}, ${move.scaleY})`,
        },
        { transform: targetTransform },
      ],
      { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  });
}

function handleSwitcherContextMenu(event: MouseEvent) {
  if (mode.value === 'stage-manager') return;
  event.preventDefault();
  const targetMode = mode.value;
  const items: ContextMenuItem[] = [
    {
      id: 'task-switcher-background',
      label: '个性化背景',
      icon: EditIcon,
      action: () => showBackgroundPickerFor(targetMode),
    },
  ];
  contextMenu.open(event.clientX, event.clientY, items);
}

function handleBackgroundConfirm(payload: BackgroundConfirmPayload) {
  const current = backgroundConfigs.value[backgroundTargetMode.value] ?? {};
  const nextBackground = withThemeBackground(
    current,
    appConfigStore.config.appearance.theme,
    payload
  );
  backgroundConfigs.value = {
    ...backgroundConfigs.value,
    [backgroundTargetMode.value]: nextBackground,
  };
  writeTaskSwitcherBackground(backgroundTargetMode.value, nextBackground);
}

function handleBackgroundReset() {
  const nextBackgrounds = { ...backgroundConfigs.value };
  delete nextBackgrounds[backgroundTargetMode.value];
  backgroundConfigs.value = nextBackgrounds;
  clearTaskSwitcherBackground(backgroundTargetMode.value);
}

function taskCardStyle(index: number) {
  const offset = index - Math.max(activeTaskIndex.value, 0);
  const orbitAngle = index * 2.399963229728653 - 0.55;
  const orbitRadius = 26 + (index % 4) * 8;
  const orbitX = Math.round(Math.cos(orbitAngle) * orbitRadius);
  const orbitY = Math.round(Math.sin(orbitAngle) * orbitRadius * 0.75);
  const orbitRot = ((index % 2 === 0 ? -1 : 1) * (2.6 + (index % 3) * 1.1)).toFixed(2);
  return {
    '--task-index': index,
    '--task-stagger': Math.min(index, 8),
    '--task-depth': `${Math.max(-8, 8 - index * 4)}px`,
    '--task-shift': `${Math.max(-8, Math.min(8, offset * 2))}px`,
    '--card-orbit-x': `${orbitX}px`,
    '--card-orbit-y': `${orbitY}px`,
    '--card-orbit-rot': `${orbitRot}deg`,
  };
}

function entryCardStyle(index: number) {
  return {
    '--task-index': index,
    '--task-depth': `${Math.max(-8, 8 - index * 4)}px`,
    '--task-shift': '0px',
  };
}

function snapshotFor(tab: AppTabDefinition) {
  return (
    props.overlaySnapshot?.snapshots[tab.url] ??
    props.overlaySnapshot?.snapshots[tab.url.split('?')[0]] ??
    getSnapshot(tab.url)
  );
}

function activateTab(tab: AppTabDefinition) {
  if (suppressNextCardClick.value) {
    suppressNextCardClick.value = false;
    return;
  }
  if (props.overlayControlled) {
    emit('action', { type: 'activate-tab', url: tab.url });
    return;
  }
  if (!router) return;
  barStore.activateTabByUrl(tab.url);
  close(() => {
    void router.push(tab.url);
  });
}

function activateEntry(tab: AppTabDefinition) {
  activateTab(tab);
}

function closeTab(tab: AppTabDefinition, event: MouseEvent) {
  event.stopPropagation();
  if (props.overlayControlled) {
    emit('action', { type: 'close-tab', tabId: tab.id });
    return;
  }
  if (!router) return;
  const fallbackUrl = barStore.closeTaskTab(tab.id);
  if (fallbackUrl) void router.push(fallbackUrl);
}

function onHorizontalWheel(event: WheelEvent) {
  if (mode.value !== 'horizontal') return;
  event.preventDefault();
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  void horizontalScrollbarRef.value?.scrollBy({ left: delta, behavior: 'auto' });
}

function onHorizontalPointerDown(event: PointerEvent) {
  if (mode.value !== 'horizontal' || event.button !== 0) return;
  const target = event.target;
  if (
    target instanceof Element &&
    !shouldStartHorizontalTaskDrag({ closest: (selector) => target.closest(selector) })
  ) {
    return;
  }
  if (
    event
      .composedPath()
      .some((node) => node instanceof Element && node.getAttribute('part') === 'thumb-x')
  )
    return;
  const viewport = horizontalScrollbarRef.value?.viewportRef;
  if (!viewport) return;
  horizontalDrag.value = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startScrollLeft: viewport.scrollLeft,
  };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function onHorizontalPointerMove(event: PointerEvent) {
  const drag = horizontalDrag.value;
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (Math.abs(event.clientX - drag.startX) > 4) suppressNextCardClick.value = true;
  const nextScrollLeft = drag.startScrollLeft - (event.clientX - drag.startX);
  void horizontalScrollbarRef.value?.scrollTo({ left: nextScrollLeft, behavior: 'auto' });
}

function onHorizontalPointerEnd(event: PointerEvent) {
  if (horizontalDrag.value?.pointerId !== event.pointerId) return;
  horizontalDrag.value = null;
  window.setTimeout(() => {
    suppressNextCardClick.value = false;
  }, 0);
}

function activateWithKeyboard(tab: AppTabDefinition, event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    activateTab(tab);
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!open.value || closing.value) return;
  if (backgroundPickerVisible.value || contextMenu.visible.value) return;
  const target = event.target;
  if (target instanceof Node && surfaceRef.value?.contains(target)) return;
  if (target instanceof Element && target.closest('.task-switcher__trigger')) return;
  close();
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.stopPropagation();
    close();
  }
}

onMounted(() => {
  emit('modeChange', mode.value);
  window.addEventListener('pointerdown', onDocumentPointerDown, true);
  window.addEventListener('keydown', onWindowKeydown, true);
});

watch(
  () => props.overlayOpen,
  (visible) => {
    if (visible) openFromHost();
    else if (rendered.value) close();
  },
  { immediate: true }
);

watch([open, mode, activeTaskIndex, showStageManagerEntries], scheduleStageManagerActiveScroll, {
  flush: 'post',
});

onBeforeUnmount(() => {
  opening = false;
  window.clearTimeout(transitionTimer);
  window.clearTimeout(enteringTimer);
  window.clearTimeout(modeSwitchTimer);
  window.removeEventListener('pointerdown', onDocumentPointerDown, true);
  window.removeEventListener('keydown', onWindowKeydown, true);
});
</script>

<template>
  <div class="task-switcher">
    <UiIconButton
      v-if="!hideTrigger"
      class="task-switcher__trigger"
      variant="ghost"
      size="lg"
      shape="square"
      :active="open || hostOverlayOpen"
      title="切换页面"
      aria-label="切换页面"
      :aria-expanded="open || hostOverlayOpen"
      @click="toggle"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3" y="4" width="8" height="7" rx="1" stroke="currentColor" stroke-width="1.6" />
        <rect x="13" y="4" width="8" height="7" rx="1" stroke="currentColor" stroke-width="1.6" />
        <rect x="3" y="13" width="8" height="7" rx="1" stroke="currentColor" stroke-width="1.6" />
        <rect x="13" y="13" width="8" height="7" rx="1" stroke="currentColor" stroke-width="1.6" />
      </svg>
    </UiIconButton>

    <Teleport to="body" :disabled="hostOverlay">
      <TaskSwitcherParticleCanvas
        v-if="!hostOverlay && switcherMounted && (open || closing)"
        :phase="closing ? 'leaving' : 'entering'"
        :mode="mode"
      />
      <div
        v-if="switcherMounted && !isStageManager"
        class="task-switcher__backdrop"
        data-tab-snapshot-overlay
        :class="[
          `task-switcher__backdrop--${mode}`,
          {
            'is-open': open,
            'is-entering': entering,
            'is-closing': closing,
            'is-mode-switching': modeSwitching,
          },
        ]"
        @pointerdown.self="close()"
        @contextmenu="handleSwitcherContextMenu"
      >
        <div
          v-if="displayedBackground"
          class="task-switcher__background"
          :style="backgroundLayerStyle"
          aria-hidden="true"
        >
          <video
            v-if="displayedBackground.type === 'video' && displayedBackground.video"
            class="task-switcher__background-video"
            :src="displayedBackground.video"
            autoplay
            loop
            muted
            playsinline
          />
        </div>
        <section
          ref="surfaceRef"
          class="task-switcher__surface"
          data-task-switcher-particle-source
          role="dialog"
          aria-modal="true"
          aria-label="页面切换器"
        >
          <header class="task-switcher__header">
            <button
              class="task-switcher__mode-button"
              type="button"
              :title="`切换到${nextModeLabel}`"
              :aria-label="`当前模式：${modeLabels[mode]}，切换到${nextModeLabel}`"
              @click="cycleMode"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M4 7h16M4 12h16M4 17h16"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linecap="round"
                />
                <circle v-if="mode === 'grid'" cx="7" cy="7" r="2" fill="currentColor" />
                <circle v-else cx="17" cy="17" r="2" fill="currentColor" />
              </svg>
            </button>
            <button
              class="task-switcher__mode-button task-switcher__background-button"
              type="button"
              title="设置蒙层背景"
              aria-label="设置蒙层背景"
              @click="openBackgroundPicker"
            >
              <EditIcon :width="17" :height="17" />
            </button>
            <span class="task-switcher__heading">已打开的页面</span>
            <button
              class="task-switcher__close"
              type="button"
              title="关闭切换器"
              aria-label="关闭切换器"
              @click="close()"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="m4 4 8 8m0-8-8 8"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </header>

          <UiScrollbar
            ref="horizontalScrollbarRef"
            class="task-switcher__main"
            :class="{ 'task-switcher__main--horizontal': mode === 'horizontal' }"
            :x="mode === 'horizontal'"
            :y="mode !== 'horizontal'"
            :size="5"
            :show-on-hover="mode === 'horizontal'"
            :always-visible="false"
            @wheel="onHorizontalWheel"
            @pointerdown="onHorizontalPointerDown"
            @pointermove="onHorizontalPointerMove"
            @pointerup="onHorizontalPointerEnd"
            @pointercancel="onHorizontalPointerEnd"
          >
            <div
              v-for="(tab, index) in taskTabs"
              :key="tab.id"
              :data-task-tab-id="tab.id"
              class="task-switcher__card"
              :class="{ 'is-active': tab.active }"
              :style="taskCardStyle(index)"
              role="button"
              tabindex="0"
              :aria-current="tab.active ? 'page' : undefined"
              @click="activateTab(tab)"
              @keydown="activateWithKeyboard(tab, $event)"
            >
              <span class="task-switcher__preview">
                <img
                  v-if="snapshotFor(tab)"
                  class="task-switcher__snapshot"
                  :src="snapshotFor(tab) ?? undefined"
                  alt=""
                />
                <span v-else class="task-switcher__placeholder">
                  <IconRenderer :icon="tab.icon || 'iconify:lucide:panels-top-left'" :size="34" />
                </span>
                <span class="task-switcher__card-icon">
                  <IconRenderer :icon="tab.icon || 'iconify:lucide:panels-top-left'" :size="18" />
                </span>
              </span>
              <span class="task-switcher__card-footer">
                <span class="task-switcher__card-title">{{ tab.name }}</span>
                <button
                  v-if="tab.id !== 'home'"
                  class="task-switcher__close"
                  type="button"
                  :aria-label="`关闭${tab.name}标签页`"
                  :title="`关闭${tab.name}标签页`"
                  @click="closeTab(tab, $event)"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="m4 4 8 8m0-8-8 8"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="round"
                    />
                  </svg>
                </button>
              </span>
            </div>
            <div v-if="taskTabs.length === 0" class="task-switcher__empty">暂无已打开的页面</div>
          </UiScrollbar>

          <nav class="task-switcher__entries" aria-label="入口页面">
            <button
              v-for="entry in entryPages"
              :key="entry.id"
              class="task-switcher__entry"
              :class="{ 'is-active': entry.active }"
              type="button"
              :aria-current="entry.active ? 'page' : undefined"
              @click="activateEntry(entry)"
            >
              <IconRenderer :icon="entry.icon || 'iconify:lucide:circle'" :size="16" />
              <span class="task-switcher__entry-label">{{ entry.name }}</span>
            </button>
          </nav>
        </section>
      </div>

      <aside
        v-if="switcherMounted && isStageManager"
        ref="surfaceRef"
        class="task-switcher__rail"
        data-task-switcher-particle-source
        data-tab-snapshot-overlay
        :class="{
          'is-open': open,
          'is-entering': entering,
          'is-closing': closing,
          'is-mode-switching': modeSwitching,
        }"
        role="dialog"
        aria-label="台前调度页面切换器"
      >
        <div class="task-switcher__rail-toolbar">
          <button
            class="task-switcher__mode-button task-switcher__rail-mode-button"
            type="button"
            :title="`切换到${nextModeLabel}`"
            :aria-label="`当前模式：${modeLabels[mode]}，切换到${nextModeLabel}`"
            @click="cycleMode"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M4 7h16M4 12h16M4 17h16"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
              />
              <circle cx="17" cy="17" r="2" fill="currentColor" />
            </svg>
          </button>
          <button
            class="task-switcher__mode-button task-switcher__rail-entry-button"
            :class="{ 'is-active': showStageManagerEntries }"
            type="button"
            title="切换固定入口"
            aria-label="切换固定入口"
            :aria-pressed="showStageManagerEntries"
            @click="showStageManagerEntries = !showStageManagerEntries"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M4 5.5h16M4 12h16M4 18.5h16"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
              />
              <circle cx="7" cy="5.5" r="1.2" fill="currentColor" />
              <circle cx="7" cy="12" r="1.2" fill="currentColor" />
              <circle cx="7" cy="18.5" r="1.2" fill="currentColor" />
            </svg>
          </button>
        </div>
        <UiScrollbar
          ref="stageManagerScrollbarRef"
          class="task-switcher__rail-list"
          :x="false"
          :y="true"
          :size="3"
          :show-on-hover="false"
          :always-visible="false"
          :aria-label="showStageManagerEntries ? '固定入口' : '已打开的页面'"
          @scroll="syncStageManagerPerspective"
        >
          <Transition
            name="task-switcher__rail-switch"
            mode="out-in"
            @after-enter="scheduleStageManagerActiveScroll"
          >
            <div v-if="showStageManagerEntries" key="entries" class="task-switcher__rail-page">
              <button
                v-for="(entry, index) in entryPages"
                :key="entry.id"
                class="task-switcher__rail-entry"
                :class="{ 'is-active': entry.active }"
                :style="entryCardStyle(index)"
                type="button"
                :aria-current="entry.active ? 'page' : undefined"
                @pointerenter="keepRailPointerTarget"
                @click="activateEntry(entry)"
              >
                <IconRenderer :icon="entry.icon || 'iconify:lucide:circle'" :size="18" />
                <span class="task-switcher__entry-label">{{ entry.name }}</span>
              </button>
              <div v-if="entryPages.length === 0" class="task-switcher__empty">暂无固定入口</div>
            </div>
            <div v-else key="tasks" class="task-switcher__rail-page">
              <div
                v-for="(tab, index) in taskTabs"
                :key="tab.id"
                :data-task-tab-id="tab.id"
                class="task-switcher__card"
                :class="{ 'is-active': tab.active }"
                :style="taskCardStyle(index)"
                role="button"
                tabindex="0"
                :aria-current="tab.active ? 'page' : undefined"
                @pointerenter="keepRailPointerTarget"
                @click="activateTab(tab)"
                @keydown="activateWithKeyboard(tab, $event)"
              >
                <span class="task-switcher__preview">
                  <img
                    v-if="snapshotFor(tab)"
                    class="task-switcher__snapshot"
                    :src="snapshotFor(tab) ?? undefined"
                    alt=""
                  />
                  <span v-else class="task-switcher__placeholder">
                    <IconRenderer :icon="tab.icon || 'iconify:lucide:panels-top-left'" :size="30" />
                  </span>
                  <span class="task-switcher__card-icon">
                    <IconRenderer :icon="tab.icon || 'iconify:lucide:panels-top-left'" :size="18" />
                  </span>
                </span>
                <span class="task-switcher__card-footer">
                  <span class="task-switcher__card-title">{{ tab.name }}</span>
                  <button
                    v-if="tab.id !== 'home'"
                    class="task-switcher__close"
                    type="button"
                    :aria-label="`关闭${tab.name}`"
                    @pointerenter="keepRailPointerTarget"
                    @click="closeTab(tab, $event)"
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path
                        d="m4 4 8 8m0-8-8 8"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linecap="round"
                      />
                    </svg>
                  </button>
                </span>
              </div>
            </div>
          </Transition>
        </UiScrollbar>
      </aside>
    </Teleport>

    <UiPersonalizationConfig
      :visible="backgroundPickerVisible"
      title="切换器背景"
      dialog-z-index="calc(var(--ui-z-topbar) + 21)"
      :current-background="editorBackground.color"
      :current-background-image="editorBackground.image"
      :current-background-video="editorBackground.video"
      :current-background-style="editorBackground.backgroundStyle"
      @close="backgroundPickerVisible = false"
      @confirm="handleBackgroundConfirm"
      @reset="handleBackgroundReset"
    />
  </div>
</template>

<style lang="scss">
@use './task_switcher.scss';
</style>
