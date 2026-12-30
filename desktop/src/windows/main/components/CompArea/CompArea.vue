<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, shallowRef } from 'vue';
import { useGridCollision } from '../../composables/useGridCollision';
import { useGridDrag } from '../../composables/useGridDrag';
import { useGridLayout } from '../../composables/useGridLayout';
import { useGridLayoutMemory } from '../../composables/useGridLayoutMemory';
import { useGridReflow } from '../../composables/useGridReflow';
import type { GridItem } from '../../types/grid';
import type { HomeCanvasApi, HomeCanvasEvents, HomeCanvasProps } from './homeLayouts';
import UiScrollbar from '../ui/UiScrollbar.vue';
import GridItemComponent from './GridItem.vue';
import { provideWidgetGrid } from '../../widgets/home/plugin_widget_viewport';

const props = defineProps<HomeCanvasProps>();
const emit = defineEmits<HomeCanvasEvents>();

const compAreaViewport = ref<HTMLElement | null>(null);
const compAreaScrollbar = ref<{
  viewportRef?: HTMLElement | null;
  refresh?: () => void | Promise<void>;
  scrollTo?: (options: ScrollToOptions) => void | Promise<void>;
  $el?: Element;
} | null>(null);
const compArea = ref<HTMLElement | null>(null);
const shouldEmitLayoutChangeAfterReflow = ref(false);
const layoutReady = ref(false);
let viewportResizeObserver: ResizeObserver | null = null;
let resizeFrame = 0;
const gridItems = computed(() => props.category.gridItems);
const visibleGridItems = computed(() => gridItems.value.filter((item) => !item.hidden));
const isAreaPanning = ref(false);

type ItemStyle = Record<string, string | number>;

type AreaPanState = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startScrollLeft: number;
  startScrollTop: number;
  moved: boolean;
};

const AREA_PAN_THRESHOLD = 4;
let areaPanState: AreaPanState | null = null;
let suppressNextAreaContextMenu = false;

// 布局记忆
const { saveSnapshot, restoreSnapshot, clearCategory: clearLayoutMemory } = useGridLayoutMemory();
let lastColNum = 0;

// 网格布局
const layoutHelpers = useGridLayout(compAreaViewport, compArea, props.config);
const {
  unitSize,
  rowNum,
  colNum,
  horizontalOffset,
  cellSize,
  compAreaStyle,
  clampCoordinate,
  toGridPosition,
  syncDraggingPosition,
  updateUnitSize,
  expandRowsForContent,
  isWithinBounds,
} = layoutHelpers;

// 碰撞检测
const { findAvailablePosition, canPlaceAt, occupySlot } = useGridCollision(
  gridItems,
  colNum,
  rowNum,
  isWithinBounds
);

// 拖拽功能
const {
  draggingItem,
  draggingPosition,
  handleItemPointerDown,
  handleItemPointerMove,
  handleItemPointerUp,
  handleItemPointerCancel,
  handleItemPointerLeave,
  cleanup: cleanupDrag,
} = useGridDrag(
  compAreaViewport,
  {
    HOLD_DELAY_MS: props.config.HOLD_DELAY_MS,
  },
  {
    cellSize,
    horizontalOffset,
    colNum,
    rowNum,
    clampCoordinate,
    toGridPosition,
    syncDraggingPosition,
    findAvailablePosition,
  },
  () => {
    // 拖拽结束后保存当前列数的快照
    saveSnapshot(props.category.id, colNum.value, gridItems.value);
    shouldEmitLayoutChangeAfterReflow.value = true;
    scheduleReflow({ forceNotify: true });
  }
);

// 布局重排
const { scheduleReflow, cancelReflow } = useGridReflow(
  gridItems,
  colNum,
  rowNum,
  draggingItem,
  canPlaceAt,
  occupySlot,
  isWithinBounds,
  () => {
    if (shouldEmitLayoutChangeAfterReflow.value) {
      shouldEmitLayoutChangeAfterReflow.value = false;
      emit('layoutChange', [...gridItems.value]);
    }
  },
  expandRowsForContent
);

function buildBaseItemStyle(item: GridItem): ItemStyle {
  const width =
    item.colSpan * unitSize.value + Math.max(0, item.colSpan - 1) * props.config.GRID_GAP;
  const height =
    item.rowSpan * unitSize.value + Math.max(0, item.rowSpan - 1) * props.config.GRID_GAP;

  return {
    width: `${width}px`,
    height: `${height}px`,
    transform: `translate3d(${(item.col - 1) * cellSize.value + horizontalOffset.value}px, ${(item.row - 1) * cellSize.value + props.config.GRID_PADDING}px, 0)`,
    transition: 'transform 0.2s ease, box-shadow 0.2s ease',
    zIndex: 'var(--ui-z-raised)',
  };
}

const baseItemStyleMap = shallowRef<Record<string, ItemStyle>>({});

const itemLayoutSignature = computed(() =>
  visibleGridItems.value
    .map((item) => `${item.id}:${item.col}:${item.row}:${item.colSpan}:${item.rowSpan}`)
    .join('|')
);

function syncBaseItemStyles() {
  const nextStyles: Record<string, ItemStyle> = {};

  for (const item of visibleGridItems.value) {
    nextStyles[item.id] = buildBaseItemStyle(item);
  }

  baseItemStyleMap.value = nextStyles;
}

watch([itemLayoutSignature, unitSize, cellSize, horizontalOffset], syncBaseItemStyles, {
  immediate: true,
});

const activeDraggingStyle = computed<ItemStyle | null>(() => {
  const item = draggingItem.value;
  if (!item) {
    return null;
  }

  return {
    ...(baseItemStyleMap.value[item.id] ?? buildBaseItemStyle(item)),
    transform: `translate3d(${draggingPosition.value.x + horizontalOffset.value}px, ${draggingPosition.value.y + props.config.GRID_PADDING}px, 0)`,
    transition: 'none',
    zIndex: 'var(--ui-z-popover)',
    willChange: 'transform',
  };
});

function getItemStyle(item: GridItem) {
  if (draggingItem.value?.id === item.id && activeDraggingStyle.value) {
    return activeDraggingStyle.value;
  }

  return baseItemStyleMap.value[item.id] ?? buildBaseItemStyle(item);
}

function handleResize() {
  if (resizeFrame) {
    window.cancelAnimationFrame(resizeFrame);
  }

  resizeFrame = window.requestAnimationFrame(() => {
    resizeFrame = 0;
    updateUnitSize(() => {
      const newColNum = colNum.value;
      let restored = false;
      if (newColNum !== lastColNum) {
        saveSnapshot(props.category.id, lastColNum, gridItems.value);
        lastColNum = newColNum;
        restored = restoreSnapshot(props.category.id, newColNum, gridItems.value);
      }

      if (restored) {
        expandRowsForContent(gridItems.value);
        return;
      }

      scheduleReflow();
    });
    void nextTick(refreshScrollbar);
  });
}

function isBlankCompAreaTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && !target.closest('.grid-item');
}

function stopAreaPan() {
  areaPanState = null;
  isAreaPanning.value = false;
  window.removeEventListener('pointermove', handleAreaPanPointerMove);
  window.removeEventListener('pointerup', handleAreaPanPointerEnd);
  window.removeEventListener('pointercancel', handleAreaPanPointerEnd);
}

function handleAreaPointerDown(event: PointerEvent) {
  if (event.button !== 2 || !isBlankCompAreaTarget(event.target)) {
    return;
  }

  const viewport = getScrollbarViewport();
  if (!viewport) {
    return;
  }

  const canPanX = viewport.scrollWidth - viewport.clientWidth > 1;
  const canPanY = viewport.scrollHeight - viewport.clientHeight > 1;
  if (!canPanX && !canPanY) {
    return;
  }

  areaPanState = {
    pointerId: event.pointerId,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startScrollLeft: viewport.scrollLeft,
    startScrollTop: viewport.scrollTop,
    moved: false,
  };

  window.addEventListener('pointermove', handleAreaPanPointerMove);
  window.addEventListener('pointerup', handleAreaPanPointerEnd);
  window.addEventListener('pointercancel', handleAreaPanPointerEnd);
}

function handleAreaPanPointerMove(event: PointerEvent) {
  if (!areaPanState || event.pointerId !== areaPanState.pointerId) {
    return;
  }

  const viewport = getScrollbarViewport();
  if (!viewport) {
    stopAreaPan();
    return;
  }

  const deltaX = event.clientX - areaPanState.startClientX;
  const deltaY = event.clientY - areaPanState.startClientY;
  if (!areaPanState.moved && Math.max(Math.abs(deltaX), Math.abs(deltaY)) < AREA_PAN_THRESHOLD) {
    return;
  }

  areaPanState.moved = true;
  isAreaPanning.value = true;
  suppressNextAreaContextMenu = true;
  viewport.scrollTo({
    left: areaPanState.startScrollLeft - deltaX,
    top: areaPanState.startScrollTop - deltaY,
    behavior: 'auto',
  });
  refreshScrollbar();
  event.preventDefault();
}

function handleAreaPanPointerEnd(event: PointerEvent) {
  if (!areaPanState || event.pointerId !== areaPanState.pointerId) {
    return;
  }

  if (areaPanState.moved) {
    suppressNextAreaContextMenu = true;
    window.setTimeout(() => {
      suppressNextAreaContextMenu = false;
    }, 300);
  }

  stopAreaPan();
}

function handleAreaPanContextMenu(event: MouseEvent) {
  if (!suppressNextAreaContextMenu) {
    return;
  }

  const viewport = getScrollbarViewport();
  if (!viewport || !(event.target instanceof Node) || !viewport.contains(event.target)) {
    return;
  }

  event.preventDefault();
  event.stopImmediatePropagation();
  suppressNextAreaContextMenu = false;
}

provideWidgetGrid({
  active: () => props.widgetsActive && !draggingItem.value && !isAreaPanning.value,
  viewport: getScrollbarViewport,
});

defineExpose<HomeCanvasApi>({
  positionFor: (item) => findAvailablePosition(item, 1, 1, { col: 1, row: 1 }),
  invalidate() {
    clearLayoutMemory(props.category.id);
    shouldEmitLayoutChangeAfterReflow.value = true;
    scheduleReflow({ forceNotify: true });
  },
});

// 监听 category 变化，重新计算布局
watch(
  () => props.category.id,
  () => {
    layoutReady.value = false;
    scrollScrollbarTo({
      left: 0,
      top: 0,
      behavior: 'auto',
    });

    initializeLayoutWhenReady();
    void nextTick(() => {
      compAreaViewport.value = getScrollbarViewport();
      refreshScrollbar();
    });
  }
);

onMounted(() => {
  viewportResizeObserver = new ResizeObserver(handleResize);
  initializeLayoutWhenReady();
  window.addEventListener('resize', handleResize);
  window.addEventListener('contextmenu', handleAreaPanContextMenu, true);
  void nextTick(() => {
    compAreaViewport.value = getScrollbarViewport();
    refreshScrollbar();
  });
});

onBeforeUnmount(() => {
  viewportResizeObserver?.disconnect();
  viewportResizeObserver = null;
  if (resizeFrame) {
    window.cancelAnimationFrame(resizeFrame);
    resizeFrame = 0;
  }
  window.removeEventListener('resize', handleResize);
  window.removeEventListener('contextmenu', handleAreaPanContextMenu, true);
  cancelReflow();
  cleanupDrag();
  stopAreaPan();
});
function getScrollbarViewport(): HTMLElement | null {
  const api = compAreaScrollbar.value;
  const exposedViewport = api?.viewportRef as unknown;
  if (exposedViewport instanceof HTMLElement) return exposedViewport;
  if (exposedViewport && typeof exposedViewport === 'object' && 'value' in exposedViewport) {
    const value = (exposedViewport as { value?: unknown }).value;
    if (value instanceof HTMLElement) return value;
  }
  const host = api?.$el instanceof HTMLElement ? api.$el : null;
  return host?.shadowRoot?.querySelector<HTMLElement>('[part="viewport"]') ?? null;
}

function initializeLayout(): boolean {
  compAreaViewport.value = getScrollbarViewport();
  if (!compAreaViewport.value) return false;
  viewportResizeObserver?.observe(compAreaViewport.value);

  updateUnitSize(() => {
    lastColNum = colNum.value;
    shouldEmitLayoutChangeAfterReflow.value = false;
    scheduleReflow();
    void nextTick(() => {
      layoutReady.value = true;
    });
  });
  return true;
}

function initializeLayoutWhenReady(attempt = 0): void {
  if (initializeLayout() || attempt >= 10) return;
  if (attempt < 3) {
    void nextTick(() => initializeLayoutWhenReady(attempt + 1));
    return;
  }
  window.setTimeout(() => initializeLayoutWhenReady(attempt + 1), 16);
}

function refreshScrollbar(): void {
  const refresh = compAreaScrollbar.value?.refresh;
  if (typeof refresh === 'function') void refresh.call(compAreaScrollbar.value);
}

function scrollScrollbarTo(options: ScrollToOptions): void {
  const scrollTo = compAreaScrollbar.value?.scrollTo;
  if (typeof scrollTo === 'function') void scrollTo.call(compAreaScrollbar.value, options);
  else getScrollbarViewport()?.scrollTo(options);
}
</script>

<template>
  <UiScrollbar
    ref="compAreaScrollbar"
    class="comp-area-viewport"
    :x="true"
    :y="true"
    :show-on-hover="true"
    :size="6"
    thumb-color="var(--workspace-scrollbar-thumb-color)"
    thumb-hover-color="var(--workspace-scrollbar-thumb-hover-color)"
    track-color="var(--workspace-scrollbar-track-color)"
  >
    <div
      class="comp-area"
      :class="{ 'comp-area--panning': isAreaPanning }"
      ref="compArea"
      :style="compAreaStyle"
      @pointerdown="handleAreaPointerDown"
    >
      <template v-if="layoutReady">
        <GridItemComponent
          v-for="item in visibleGridItems"
          :key="item.id"
          :item="item"
          :isDragging="draggingItem?.id === item.id"
          :style="getItemStyle(item)"
          @pointerdown="handleItemPointerDown(item, $event)"
          @pointermove="handleItemPointerMove($event)"
          @pointerup="handleItemPointerUp($event)"
          @pointercancel="handleItemPointerCancel($event)"
          @pointerleave="handleItemPointerLeave($event)"
          @open="emit('open', $event)"
          @delete="emit('delete', $event)"
          @edit="emit('edit', $event)"
        />
      </template>
    </div>
  </UiScrollbar>
</template>

<style lang="scss" scoped>
.comp-area-viewport {
  position: relative;
  width: 100%;
  height: 100%;
}

.comp-area {
  position: relative;
  min-width: 100%;
  min-height: 100%;
  z-index: 1;
}

.comp-area--panning {
  cursor: grabbing;
  user-select: none;
}
</style>
