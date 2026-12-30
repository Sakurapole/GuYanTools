<script lang="ts" setup>
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  provide,
  reactive,
  ref,
  watch,
} from 'vue';
import { useEventListener } from '@vueuse/core';
import type {
  AppSettingsCardPlacement,
  AppSettingsCardPlacements,
  AppSettingsTabId,
} from '@/contracts/app_config';
import { isAppMotionReduced } from '@/windows/app_motion';
import { useCanvasPhysics } from '../../composables/useCanvasPhysics';
import { useContextMenu, type ContextMenuItem } from '../../composables/useContextMenu';
import { useAppConfigStore } from '../../stores/app_config_store';
import UiButton from '../../components/ui/UiButton.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import SettingsCardPreview from './SettingsCardPreview.vue';
import SettingsCardSizeDialog from './SettingsCardSizeDialog.vue';
import { settingsGroupContext } from './SettingsGroup.vue';
import SettingsIcon from './SettingsIcon.vue';
import {
  editCardPlacement,
  layoutSettingsCards,
  moveSettingsCard,
  SETTINGS_CARD_GAP,
  SETTINGS_CARD_INSET,
  settingsCardRects,
  settingsCategories,
} from './settingsCardLayout';
import { useSettingsCardDrag } from './useSettingsCardDrag';

const props = defineProps<{
  cards: boolean;
  order: AppSettingsTabId[];
  placements?: AppSettingsCardPlacements;
  expanded?: AppSettingsTabId;
}>();
const emit = defineEmits<{
  open: [key: AppSettingsTabId];
  close: [];
  reorder: [order: AppSettingsTabId[]];
  placements: [placements: AppSettingsCardPlacements];
}>();

const viewport = ref<HTMLElement>();
const world = ref<HTMLElement>();
const config = useAppConfigStore();
const menu = useContextMenu();
const sizing = ref<AppSettingsTabId>();
const sizingIndex = computed(() => (sizing.value ? props.order.indexOf(sizing.value) : -1));
const placements = computed(() => props.placements ?? {});
const overview = computed(() => props.cards && !props.expanded);
// Keep open groups when a search temporarily replaces the cards with results.
provide(settingsGroupContext, {
  tab: computed(() => (props.cards ? props.expanded : undefined)),
  expanded: reactive(new Set<string>()),
});

function translate(x: number, y: number) {
  if (world.value) world.value.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  if (viewport.value) viewport.value.style.backgroundPosition = `${x}px ${y}px`;
}

const physics = useCanvasPhysics({
  viewport,
  infinite: () => true,
  acceptWheel: (event) => !event.ctrlKey,
  onFrame: translate,
});
const { viewportWidth, viewportHeight, getOffset, centerTo, isDragging: panning } = physics;
const baseFontSize = computed(() => config.config.appearance.baseFontSize);
const cardCount = computed(() => props.order.length);
const slots = computed(() =>
  settingsCardRects(viewportWidth.value, viewportHeight.value, cardCount.value, baseFontSize.value)
);
const rects = computed(() => layoutSettingsCards(slots.value, props.order, placements.value));

function place(id: AppSettingsTabId, patch: AppSettingsCardPlacement) {
  emit('placements', editCardPlacement(slots.value, props.order, placements.value, id, patch));
}

function applySize(id: AppSettingsTabId, size: AppSettingsCardPlacement['size']) {
  sizing.value = undefined;
  place(id, { size });
  void nextTick(() => reveal(props.order.indexOf(id)));
}

function reorder(from: number, to: number) {
  const order = moveSettingsCard(props.order, from, to);
  if (order) emit('reorder', order);
}

const sort = useSettingsCardDrag({
  viewport,
  rects,
  getOffset,
  panTo: (x, y) => centerTo(x, y, true),
  onDrop({ from, to, x, y }) {
    if (to >= 0) reorder(from, to);
    else {
      const original = rects.value[from];
      if (original.x !== x || original.y !== y) place(props.order[from], { position: { x, y } });
    }
  },
});
const { drag } = sort;

function cardStyle(index: number) {
  const rect = rects.value[index];
  const moving = drag.value?.from === index ? drag.value : undefined;
  const expanded = props.order[index] === props.expanded;
  let { x, y, width } = rect;
  if (expanded) {
    const inset = SETTINGS_CARD_INSET;
    const offset = getOffset();
    width = Math.min(1320, viewportWidth.value - 2 * inset);
    x = (viewportWidth.value - width) / 2 - offset.x;
    y = inset - offset.y;
  }
  return {
    width: `${width}px`,
    height: expanded ? 'auto' : `${rect.height}px`,
    maxHeight: expanded ? `${viewportHeight.value - 2 * SETTINGS_CARD_INSET}px` : undefined,
    transform: `translate3d(${moving?.x ?? x}px, ${moving?.y ?? y}px, 0)`,
  };
}

function stop() {
  sort.cancel();
  physics.cancelGesture();
}

function recenter() {
  stop();
  centerTo(0, 0, isAppMotionReduced());
}

function showLocations(event: MouseEvent) {
  if (!overview.value) return;
  stop();
  const trigger = (event.currentTarget as HTMLElement).getBoundingClientRect();
  menu.open(
    trigger.left,
    trigger.bottom + 4,
    props.order.map((id) => ({
      id: 'settings-card-locate-' + id,
      label: settingsCategories[id].label,
      icon: SettingsIcon,
      iconProps: { name: id },
      action() {
        const rect = rects.value[props.order.indexOf(id)];
        if (!rect || !overview.value) return;
        centerTo(
          Math.max(SETTINGS_CARD_INSET, (viewportWidth.value - rect.width) / 2) - rect.x,
          Math.max(SETTINGS_CARD_INSET, (viewportHeight.value - rect.height) / 2) - rect.y,
          isAppMotionReduced()
        );
        void nextTick(() =>
          world.value
            ?.querySelector<HTMLElement>(`[data-tab="${id}"] button`)
            ?.focus({ preventScroll: true })
        );
      },
    }))
  );
}

function cardMenu(event: MouseEvent, id: AppSettingsTabId) {
  if (!overview.value || drag.value) return;
  stop();
  const current = placements.value[id];
  const items: ContextMenuItem[] = [
    {
      id: 'settings-card-size',
      label: '调整卡片大小…',
      icon: SettingsIcon,
      iconProps: { name: 'size' },
      action: () => {
        sizing.value = id;
      },
    },
    {
      id: 'settings-card-auto-size',
      label: '恢复自适应大小',
      disabled: !current?.size,
      action: () => applySize(id, undefined),
    },
    {
      id: 'settings-card-auto-position',
      label: '恢复自动位置',
      disabled: !current?.position,
      action: () => {
        place(id, { position: undefined });
        void nextTick(() => reveal(props.order.indexOf(id)));
      },
    },
  ];
  const target = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const keyboard = !event.clientX && !event.clientY;
  menu.open(
    keyboard ? target.left : event.clientX,
    keyboard ? target.bottom : event.clientY,
    items
  );
}

function dismissTools() {
  sizing.value = undefined;
  if (menu.items.value[0]?.id.startsWith('settings-card-')) menu.close();
  stop();
}

function clickBackdrop(event: MouseEvent) {
  if (!props.cards || !props.expanded || event.defaultPrevented) return;
  if (event.target !== world.value && event.target !== viewport.value) return;
  if (!document.querySelector('[data-gt-overlay]')) emit('close');
}

function pressCard(event: PointerEvent, index: number) {
  if (panning.value) return;
  physics.cancelGesture();
  sort.start(event, index);
}

function movePointer(event: PointerEvent) {
  if (!overview.value) return;
  sort.move(event);
  physics.onPointerMove(event);
}

function onWheel(event: WheelEvent) {
  if (!overview.value || drag.value) return;
  physics.onWheel(event);
  if (isAppMotionReduced()) physics.cancelGesture();
}

function releasePointer(event: PointerEvent) {
  sort.finish(event);
  physics.onPointerUp(event);
  if (isAppMotionReduced()) physics.cancelGesture();
}

function reveal(index: number) {
  const rect = rects.value[index];
  if (!rect || drag.value) return;
  const offset = getOffset();
  // Use the live viewport with the destination slot. The animated tile can
  // still be in its previous position, so applying its delta again overshoots.
  const view = viewport.value;
  const fit = (value: number, start: number, length: number, size: number) =>
    Math.max(
      SETTINGS_CARD_INSET - start,
      Math.min(size - SETTINGS_CARD_INSET - start - length, value)
    );
  centerTo(
    fit(offset.x, rect.x, rect.width, view?.clientWidth || viewportWidth.value),
    fit(offset.y, rect.y, rect.height, view?.clientHeight || viewportHeight.value),
    true
  );
}

async function onCardKey(event: KeyboardEvent, index: number) {
  if (!event.altKey || !['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key))
    return;
  event.preventDefault();
  event.stopPropagation();
  const to = index + (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
  if (to < 0 || to >= props.order.length) return;
  const button = event.currentTarget as HTMLButtonElement;
  reorder(index, to);
  // Vue can move the focused node with insertBefore, which resets native focus.
  await nextTick();
  button.focus({ preventScroll: true });
  reveal(to);
}

function escape(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return;
  if (overview.value) stop();
  else if (
    props.cards &&
    !document.querySelector('[data-gt-overlay] [data-overlay-mask]') &&
    !event
      .composedPath()
      .some(
        (node) =>
          node instanceof Element &&
          node.matches('input, textarea, select, gt-select, [contenteditable=true]')
      )
  ) {
    emit('close');
  }
}

// Searching temporarily replaces the canvas with the shared results. Keep the camera.
watch(world, (element) => {
  if (element) {
    const { x, y } = getOffset();
    translate(x, y);
  }
});
watch([() => props.cards, () => props.expanded], dismissTools);
watch(slots, (next, previous) => {
  stop();
  if (!overview.value || !previous.length || Object.keys(placements.value).length) return;
  const { x, y } = getOffset();
  if (x === 0 && y === 0) return;
  // Follow the first visible row when crossing a column breakpoint.
  const index = previous.findIndex((r) => r.y + r.height + y > 0 && r.x + r.width + x > 0);
  if (next[index]) reveal(index);
  else centerTo(0, 0, true);
});
watch(
  () => props.expanded,
  async (selected, previous) => {
    if (!props.cards) return;
    await nextTick();
    if (selected) {
      world.value
        ?.querySelector<HTMLElement>('.settings-tile--open')
        ?.focus({ preventScroll: true });
    } else if (previous) {
      const index = props.order.indexOf(previous);
      reveal(index);
      world.value
        ?.querySelector<HTMLElement>(`[data-tab="${previous}"] button`)
        ?.focus({ preventScroll: true });
    }
  }
);
useEventListener(window, 'blur', stop);
onActivated(physics.computeBounds);
onDeactivated(dismissTools);
onBeforeUnmount(dismissTools);
defineExpose({ recenter, showLocations });
</script>

<template>
  <div
    ref="viewport"
    class="settings-surface"
    :style="{ '--settings-card-gap': `${SETTINGS_CARD_GAP}px` }"
    :class="{ 'settings-surface--board': overview, 'settings-surface--dragging': panning || drag }"
    @pointerdown="overview && physics.onPointerDown($event)"
    @pointermove="movePointer"
    @pointerup="overview && releasePointer($event)"
    @pointerleave="overview && !panning && !drag && physics.onPointerUp($event)"
    @pointercancel="stop"
    @wheel="onWheel"
    @click="clickBackdrop"
    @keydown.esc="escape"
  >
    <UiScrollbar v-if="!cards" :x="false" :size="8" class="settings-scroll">
      <slot />
    </UiScrollbar>
    <div v-else ref="world" class="settings-world" role="group" aria-label="设置卡片画布">
      <section
        v-for="(key, index) in order"
        :key="key"
        class="settings-tile"
        :data-tab="key"
        :style="cardStyle(index)"
        :inert="expanded && expanded !== key ? true : undefined"
        :tabindex="expanded === key ? -1 : undefined"
        :aria-label="expanded === key ? settingsCategories[key].label : undefined"
        :class="{
          'settings-tile--open': expanded === key,
          'settings-tile--moving': drag?.from === index,
          'settings-tile--target': drag?.to === index && drag.from !== index,
        }"
      >
        <button
          v-if="expanded !== key"
          type="button"
          class="settings-tile__cover"
          :aria-label="settingsCategories[key].label"
          :aria-description="settingsCategories[key].description"
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
          @contextmenu.prevent.stop="cardMenu($event, key)"
          @pointerdown.stop="pressCard($event, index)"
          @lostpointercapture="sort.cancel"
          @keydown="onCardKey($event, index)"
          @focus="($event.target as HTMLElement).matches(':focus-visible') && reveal(index)"
          @click="sort.canOpen($event) && emit('open', key)"
        >
          <SettingsCardPreview :tab="key" />
        </button>
        <template v-else>
          <div class="settings-tile__header">
            <UiButton size="sm" variant="ghost" @click="emit('close')">
              <template #prefix><SettingsIcon name="back" /></template>
              返回全部设置
            </UiButton>
            <h2><SettingsIcon :name="key" />{{ settingsCategories[key].label }}</h2>
          </div>
          <UiScrollbar :x="false" :size="5" class="settings-scroll">
            <slot />
          </UiScrollbar>
        </template>
      </section>
    </div>
    <div v-if="drag" class="settings-drag-hint" aria-hidden="true">
      <template v-if="drag.to >= 0">松开排序 · 按住 Shift 自由摆放</template>
      <template v-else>放置到 ({{ drag.x }}, {{ drag.y }})</template>
    </div>
    <SettingsCardSizeDialog
      v-if="sizing && sizingIndex >= 0"
      :title="settingsCategories[sizing].label"
      :current="rects[sizingIndex]"
      :defaults="slots[sizingIndex]"
      @apply="applySize(sizing, $event)"
      @close="sizing = undefined"
    />
  </div>
</template>

<style scoped lang="scss">
.settings-surface {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: clip;
  isolation: isolate;
}

.settings-surface--board {
  touch-action: none;
  user-select: none;
  cursor: grab;
  background-image: radial-gradient(circle, var(--ui-border-subtle) 1px, transparent 1px);
  background-size: 20px 20px;
}

.settings-world {
  position: absolute;
  inset: 0;
}

.settings-drag-hint {
  position: absolute;
  inset: auto auto 16px 50%;
  transform: translateX(-50%);
  max-width: calc(100% - 24px);
  width: max-content;
  padding: 6px 12px;
  pointer-events: none;
  border: 1px solid var(--ui-border-accent);
  background: var(--ui-surface-panel);
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
  font-variant-numeric: tabular-nums;
  box-shadow: var(--ui-shadow-sm);
}

.settings-tile {
  position: absolute;
  top: 0;
  left: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  border-radius: var(--ui-card-board-radius);
  interpolate-size: allow-keywords;
  border: 1px solid var(--ui-border-subtle);
  background: var(--ui-surface-panel);
  box-shadow: 0 1px 3px color-mix(in srgb, var(--ui-text-primary) 4%, transparent);
  transition:
    transform var(--ui-motion-duration-slow) var(--ui-motion-ease-emphasized),
    width var(--ui-motion-duration-slow) var(--ui-motion-ease-emphasized),
    height var(--ui-motion-duration-slow) var(--ui-motion-ease-emphasized),
    opacity var(--ui-motion-duration-fast) var(--ui-motion-ease-standard),
    border-color var(--ui-motion-duration-fast) var(--ui-motion-ease-standard),
    box-shadow var(--ui-motion-duration-fast) var(--ui-motion-ease-standard);

  &[inert] {
    pointer-events: none;
    opacity: 0.22;
    filter: blur(2px);
  }
}

.settings-tile__cover {
  container-type: size;
  border-radius: inherit;
  border: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  width: 100%;
  height: 100%;
  padding: 0;
  cursor: pointer;
  overflow: clip;
  touch-action: none;

  &:focus-visible {
    outline: 2px solid var(--gt-color-primary);
    outline-offset: 2px;
  }
}

.settings-surface--board .settings-tile:hover {
  border-color: var(--ui-border-accent);
  box-shadow: var(--ui-shadow-sm);
}

.settings-surface--dragging,
.settings-surface--dragging .settings-tile__cover {
  cursor: grabbing;
}

.settings-tile--moving {
  z-index: 2;
  opacity: 0.84;
  transition: none;
  pointer-events: none;
  box-shadow: var(--ui-shadow-lg);
}

.settings-tile--target {
  outline: 2px dashed var(--gt-color-primary);
  outline-offset: 1px;
}

.settings-tile--open {
  z-index: 1;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  outline: none;
  overflow: clip;
  background: var(--ui-surface-panel-muted);
  box-shadow: var(--ui-shadow-sm);
}

.settings-tile__header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 6px 10px;
  background: var(--ui-surface-panel);
  border-bottom: 1px solid var(--ui-border-subtle);

  h2 {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-font-size-lg);
    margin: 0;
    padding-left: 16px;
    border-left: 1px solid var(--ui-border-subtle);
  }
}

.settings-scroll {
  display: block;
  height: 100%;
  min-height: 0;
}

.settings-tile--open .settings-scroll {
  height: auto;
  container: settings-detail / inline-size;

  &::part(rail-y) {
    right: 0;
  }
}
</style>
