<script lang="ts" setup>
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch,
} from 'vue';
import { useEventListener } from '@vueuse/core';
import { useCanvasPhysics } from '../../composables/useCanvasPhysics';
import { useHomeLocator } from '../../composables/useHomeLocator';
import { clearFloatingControl, locateWallCards } from './wallLocation';
import { provideWidgetGrid } from '../../widgets/home/plugin_widget_viewport';
import { getWidgetFocusSize } from '../../widgets/home/registry';
import type { GridItem } from '../../types/grid';
import AddIcon from '../svgs/icons/AddIcon.vue';
import UiButton from '../ui/UiButton.vue';
import GridItemComponent from './GridItem.vue';
import type { HomeCanvasApi, HomeCanvasEvents, HomeCanvasProps } from './homeLayouts';
import { buildInfiniteWall, findWallPosition, WALL_INSET, wallRect } from './wallLayout';
import { isWidgetControl } from './widgetPointer';
import { useWallDrag } from './useWallDrag';

const props = defineProps<HomeCanvasProps>();
const emit = defineEmits<HomeCanvasEvents>();
const viewport = ref<HTMLElement>();
const world = ref<HTMLElement>();
const gap = props.config.GRID_GAP;
const step = props.config.FIXED_UNIT_SIZE + gap;
const selectedId = ref('');
const active = ref(true);
const selection = computed(() => {
  if (!selectedId.value) return undefined;
  const item = props.category.gridItems.find(
    (entry) => entry.id === selectedId.value && !entry.hidden
  );
  const size = item && getWidgetFocusSize(item);
  return size && { id: selectedId.value, size };
});

function acceptsWheel(event: WheelEvent) {
  if (event.defaultPrevented || event.ctrlKey || !props.widgetsActive || isWidgetControl(event))
    return false;
  // Let internal lists and native plugin surfaces scroll before the canvas.
  const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
  const dy = event.shiftKey ? 0 : event.deltaY;
  const canScroll = (delta: number, offset: number, extent: number) =>
    delta < 0 ? offset > 0 : delta > 0 && offset + 1 < extent;
  for (const node of event.composedPath()) {
    if (node === viewport.value) break;
    if (!(node instanceof HTMLElement)) continue;
    if (node.matches('.plugin-widget, [data-no-drag]')) return false;
    if (
      (canScroll(dy, node.scrollTop, node.scrollHeight - node.clientHeight) &&
        /auto|scroll/.test(getComputedStyle(node).overflowY)) ||
      (canScroll(dx, node.scrollLeft, node.scrollWidth - node.clientWidth) &&
        /auto|scroll/.test(getComputedStyle(node).overflowX))
    )
      return false;
  }
  return true;
}

const physics = useCanvasPhysics({
  viewport,
  infinite: () => true,
  bucketSize: step,
  allowSecondaryPan: true,
  acceptWheel: acceptsWheel,
  onFrame(x, y) {
    if (world.value) world.value.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  },
});
const {
  viewportWidth,
  viewportHeight,
  getOffset,
  centerTo,
  isDragging: panning,
  isSettling,
} = physics;
const base = computed(() => buildInfiniteWall(props.category.gridItems));
const layout = computed(() =>
  selection.value ? buildInfiniteWall(props.category.gridItems, selection.value) : base.value
);

const away = computed(() => {
  if (panning.value || isSettling.value || !layout.value.slots.length) return false;
  const x = physics.offsetX.value;
  const y = physics.offsetY.value;
  return !layout.value.slots.some((slot) => {
    const box = wallRect(slot, step, gap);
    return (
      box.x + x + box.width > 0 &&
      box.y + y + box.height > 0 &&
      box.x + x < viewportWidth.value &&
      box.y + y < viewportHeight.value
    );
  });
});

function categoryControl() {
  return (
    viewport.value?.closest('.home-container')?.querySelector<HTMLElement>('.category-anchor') ??
    null
  );
}

function controlRect() {
  const view = viewport.value?.getBoundingClientRect();
  const control = categoryControl()?.getBoundingClientRect();
  if (!view || !control?.width || !control.height) return undefined;
  return {
    x: control.left - view.left,
    y: control.top - view.top,
    width: control.width,
    height: control.height,
  };
}

function returnToCards(immediate = false) {
  if (!base.value.slots.length) return;
  stop();
  selectedId.value = '';
  const offset = locateWallCards(
    base.value.slots.map((slot) => wallRect(slot, step, gap)),
    { width: viewportWidth.value, height: viewportHeight.value },
    getOffset(),
    controlRect()
  );
  if (offset) centerTo(offset.x, offset.y, immediate || reducedMotion());
}

useHomeLocator(
  () => active.value && props.widgetsActive && base.value.slots.length > 0,
  () => returnToCards()
);

function reducedMotion() {
  return (
    viewport.value &&
    getComputedStyle(viewport.value).getPropertyValue('--gt-motion-preference').trim() === 'reduce'
  );
}

const { drag, start, cancel, guardClick, resetClick } = useWallDrag({
  viewport,
  layout: base,
  step,
  gap,
  getOffset,
  moveCanvas: (x, y) => centerTo(x, y, true),
  onStart() {
    selectedId.value = '';
    physics.cancelGesture();
  },
  onDrop(item, point) {
    item.preferredCol = item.col = point.col;
    item.preferredRow = item.row = point.row;
    emit('layoutChange', [item]);
  },
});

provideWidgetGrid({
  active: () =>
    active.value && props.widgetsActive && !drag.value && !panning.value && !isSettling.value,
  viewport: () => viewport.value ?? null,
  floatingControl: categoryControl,
});

// Unmoved widgets keep the same style object while the pointer moves.
const slots = computed(() =>
  layout.value.slots.map((slot) => {
    const rect = wallRect(slot, step, gap);
    return {
      item: slot.item,
      style: {
        width: rect.width + 'px',
        height: rect.height + 'px',
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
        zIndex: selection.value?.id === slot.item.id ? 2 : 1,
      },
    };
  })
);

function slotStyle(slot: (typeof slots.value)[number]) {
  const moving = drag.value;
  if (!moving || moving.slot.item.id !== slot.item.id) return slot.style;
  return {
    ...slot.style,
    transform: `translate3d(${moving.x}px, ${moving.y}px, 0)`,
    zIndex: 3,
  };
}

const dropStyle = computed(() => {
  const moving = drag.value;
  if (!moving) return undefined;
  const rect = wallRect({ ...moving.slot, ...moving.target }, step, gap);
  return {
    width: rect.width + 'px',
    height: rect.height + 'px',
    transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
  };
});

function reveal(id: string, immediate = false) {
  const slot = layout.value.slots.find((entry) => entry.item.id === id);
  if (!slot) return;
  const rect = wallRect(slot, step, gap);
  const offset = getOffset();
  const fit = (pos: number, length: number, current: number, available: number) => {
    const first = WALL_INSET - pos;
    const last = available - WALL_INSET - pos - length;
    return last < first ? first : Math.max(first, Math.min(last, current));
  };
  const { x, y } = clearFloatingControl(
    {
      x: fit(rect.x, rect.width, offset.x, viewportWidth.value),
      y: fit(rect.y, rect.height, offset.y, viewportHeight.value),
    },
    [rect],
    { width: viewportWidth.value, height: viewportHeight.value },
    controlRect()
  );
  if (x === offset.x && y === offset.y) return;
  centerTo(x, y, immediate || reducedMotion());
}

function select(item: GridItem) {
  if (drag.value || !props.widgetsActive) return;
  selectedId.value = item.id !== selectedId.value && getWidgetFocusSize(item) ? item.id : '';
  if (selectedId.value) void nextTick(() => reveal(selectedId.value));
}

function edit(item: GridItem) {
  selectedId.value = '';
  emit('edit', item);
}

function handleFocus(event: FocusEvent) {
  if (drag.value) return;
  const element = event.target as HTMLElement;
  const id = element.closest<HTMLElement>('.grid-item')?.dataset.widgetId;
  if (id && element.matches(':focus-visible')) reveal(id, true);
}

function onPointerDown(event: PointerEvent) {
  resetClick();
  if (drag.value || !props.widgetsActive) return;
  if ((event.target as Element).closest('.grid-item')) {
    if (isSettling.value) physics.cancelGesture();
    return;
  }
  if (!isWidgetControl(event)) physics.onPointerDown(event);
}

function blankClick(event: MouseEvent) {
  if ((event.target as Element).closest('.grid-item') || physics.shouldIgnoreClick()) return;
  selectedId.value = '';
}

function context(event: MouseEvent) {
  if ((event.target as Element).closest('.grid-item')) return;
  if (panning.value || physics.shouldIgnoreClick()) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  selectedId.value = '';
}

function stop() {
  cancel();
  physics.cancelGesture();
}

useEventListener(window, 'blur', stop);
useEventListener(window, 'keydown', (event) => {
  if (!active.value || !props.widgetsActive || event.defaultPrevented || event.key !== 'Escape')
    return;
  if (drag.value || panning.value) {
    event.preventDefault();
    stop();
  } else if (selection.value && !document.querySelector('[data-gt-overlay] [data-overlay-mask]')) {
    selectedId.value = '';
  }
});

watch([viewportWidth, viewportHeight], () => {
  if (!active.value) return;
  stop();
  if (selectedId.value && !selection.value) selectedId.value = '';
  if (selection.value) reveal(selection.value.id, true);
});
onMounted(() => {
  if (away.value) returnToCards(true);
});
watch(
  () => props.category.id,
  () => {
    stop();
    selectedId.value = '';
    centerTo(0, 0, true);
    if (away.value) returnToCards(true);
  }
);
watch(
  () => props.widgetsActive,
  (enabled) => {
    if (!enabled) stop();
  }
);
watch(
  () => base.value.slots.map((slot) => slot.item.id),
  (ids, previous) => {
    if (selectedId.value && !ids.includes(selectedId.value)) selectedId.value = '';
    if (!ids.length && previous.length) centerTo(0, 0, true);
    if (drag.value && !ids.includes(drag.value.slot.item.id)) cancel();
    if (ids.length > previous.length) {
      const added = ids.find((id) => !previous.includes(id));
      if (added) void nextTick(() => reveal(added));
    }
  }
);
onActivated(() => {
  active.value = true;
  physics.computeBounds();
});
onDeactivated(() => {
  active.value = false;
  stop();
});
onBeforeUnmount(physics.cancelGesture);

defineExpose<HomeCanvasApi>({
  positionFor(item, pointer) {
    const bounds = viewport.value?.getBoundingClientRect();
    const { x, y } = getOffset();
    const target =
      pointer && bounds
        ? {
            col: Math.floor((pointer.x - bounds.left - x - WALL_INSET) / step) + 1,
            row: Math.floor((pointer.y - bounds.top - y - WALL_INSET) / step) + 1,
          }
        : { col: 1, row: 1 };
    return findWallPosition(item, target, base.value.slots);
  },
});
</script>

<template>
  <div
    ref="viewport"
    class="comp-area-viewport infinite-wall"
    :class="{ 'infinite-wall--panning': panning, 'infinite-wall--moving': drag }"
    @pointerdown.capture="onPointerDown"
    @pointermove="physics.onPointerMove"
    @pointerup="physics.onPointerUp"
    @pointercancel="stop"
    @pointerleave="!panning && physics.onPointerUp($event)"
    @wheel="!drag && physics.onWheel($event)"
    @click.capture="guardClick"
    @dblclick.capture="guardClick"
    @click="blankClick"
    @contextmenu="context"
    @focusin="handleFocus"
  >
    <div ref="world" class="comp-area infinite-wall__world">
      <div v-if="drag" class="infinite-wall__drop" :style="dropStyle" aria-hidden="true" />
      <GridItemComponent
        v-for="slot in slots"
        :key="slot.item.id"
        :item="slot.item"
        wall
        :focus-size="selection?.id === slot.item.id ? selection.size : undefined"
        :is-dragging="drag?.slot.item.id === slot.item.id"
        :style="slotStyle(slot)"
        @pointerdown="widgetsActive && start(slot.item, $event)"
        @select="select"
        @open="emit('open', $event)"
        @delete="emit('delete', $event)"
        @edit="edit"
      />
    </div>
    <UiButton
      v-if="away && !drag"
      class="infinite-wall__return"
      variant="secondary"
      @click="returnToCards()"
    >
      回到卡片
    </UiButton>
    <UiButton
      v-if="!layout.slots.length"
      class="infinite-wall__create"
      variant="secondary"
      @click="emit('create')"
    >
      <template #prefix><AddIcon /></template>
      新建组件
    </UiButton>
  </div>
</template>

<style lang="scss" scoped>
.infinite-wall {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: clip;
  touch-action: none;
  user-select: none;
  cursor: grab;
  isolation: isolate;
}

.infinite-wall--panning,
.infinite-wall--moving {
  cursor: grabbing;
}

.infinite-wall__world {
  position: absolute;
  inset: 0;
  will-change: transform;
}

.infinite-wall__drop {
  position: absolute;
  box-sizing: border-box;
  pointer-events: none;
  border: 2px dashed var(--ui-button-primary-bg);
  background: color-mix(in srgb, var(--ui-button-primary-bg) 20%, transparent);
}

.infinite-wall__return {
  position: absolute;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%);
}

.infinite-wall__create {
  position: absolute;
  inset: 50% auto auto 50%;
  transform: translate(-50%, -50%);
}
</style>
