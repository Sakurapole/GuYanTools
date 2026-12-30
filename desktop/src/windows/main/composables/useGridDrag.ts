import { ref, type Ref } from 'vue';
import type { GridItem, PendingDragState } from '../types/grid';

/**
 * 网格拖拽 composable
 * 负责处理网格项的拖拽交互
 */
export function useGridDrag(
  viewport: Ref<HTMLElement | null>,
  config: {
    HOLD_DELAY_MS: number;
  },
  layoutHelpers: {
    cellSize: Ref<number>;
    horizontalOffset: Ref<number>;
    colNum: Ref<number>;
    rowNum: Ref<number>;
    clampCoordinate: (value: number, min: number, max: number) => number;
    toGridPosition: (value: number) => number;
    syncDraggingPosition: (item: GridItem, draggingPosition: Ref<{ x: number; y: number }>) => void;
    findAvailablePosition: (
      item: GridItem,
      targetCol: number,
      targetRow: number,
      initialPosition: { col: number; row: number }
    ) => { col: number; row: number };
  },
  onDragEnd: () => void
) {
  const draggingItem = ref<GridItem | null>(null);
  const activePointerId = ref<number | null>(null);
  const draggingPosition = ref({ x: 0, y: 0 });
  const captureTarget = ref<HTMLElement | null>(null);
  const initialPosition = ref({ col: 1, row: 1 });
  const holdTimerId = ref<number | null>(null);
  const pendingDrag = ref<PendingDragState | null>(null);
  const isListeningToWindow = ref(false);
  let dragViewport: HTMLElement | null = null;
  let pointerPosition = { x: 0, y: 0 };
  let pointerOffset = { x: 0, y: 0 };

  function clearHoldTimer() {
    if (holdTimerId.value !== null) {
      clearTimeout(holdTimerId.value);
      holdTimerId.value = null;
    }
  }

  function cancelPendingHold(pointerId?: number) {
    if (pendingDrag.value && pointerId !== undefined && pendingDrag.value.pointerId !== pointerId) {
      return;
    }
    clearHoldTimer();
    pendingDrag.value = null;
  }

  function getScrolledPointerPosition() {
    return {
      x: pointerPosition.x + (dragViewport?.scrollLeft ?? 0),
      y: pointerPosition.y + (dragViewport?.scrollTop ?? 0),
    };
  }

  function updateDraggingPosition() {
    const item = draggingItem.value;
    if (!item) return;

    const pointer = getScrolledPointerPosition();
    const rawX = pointer.x - layoutHelpers.horizontalOffset.value - pointerOffset.x;
    const rawY = pointer.y - pointerOffset.y;
    const maxX = (layoutHelpers.colNum.value - item.colSpan) * layoutHelpers.cellSize.value;
    const maxY = (layoutHelpers.rowNum.value - item.rowSpan) * layoutHelpers.cellSize.value;

    draggingPosition.value = {
      x: layoutHelpers.clampCoordinate(rawX, 0, Math.max(0, maxX)),
      y: layoutHelpers.clampCoordinate(rawY, 0, Math.max(0, maxY)),
    };
  }

  function handlePointerMove(event: PointerEvent) {
    if (event.pointerId !== activePointerId.value) return;

    pointerPosition = { x: event.clientX, y: event.clientY };
    updateDraggingPosition();
  }

  function stopDragging(event?: PointerEvent) {
    if (!draggingItem.value) return;
    if (event && activePointerId.value !== null && event.pointerId !== activePointerId.value)
      return;

    if (event?.type === 'pointerup') handlePointerMove(event);

    const item = draggingItem.value;

    const snappedCol = layoutHelpers.clampCoordinate(
      layoutHelpers.toGridPosition(draggingPosition.value.x),
      1,
      Math.max(1, layoutHelpers.colNum.value - item.colSpan + 1)
    );
    const snappedRow = layoutHelpers.clampCoordinate(
      layoutHelpers.toGridPosition(draggingPosition.value.y),
      1,
      Math.max(1, layoutHelpers.rowNum.value - item.rowSpan + 1)
    );

    const finalPosition = layoutHelpers.findAvailablePosition(
      item,
      snappedCol,
      snappedRow,
      initialPosition.value
    );

    item.col = finalPosition.col;
    item.row = finalPosition.row;
    item.isDragging = false;
    item.hidden = false;
    item.preferredCol = finalPosition.col;
    item.preferredRow = finalPosition.row;

    if (captureTarget.value && activePointerId.value !== null) {
      try {
        captureTarget.value.releasePointerCapture(activePointerId.value);
      } catch {
        // ignore release errors
      }
    }

    draggingItem.value = null;
    activePointerId.value = null;
    captureTarget.value = null;
    dragViewport?.removeEventListener('scroll', updateDraggingPosition);
    dragViewport = null;

    // 移除窗口事件监听器
    if (isListeningToWindow.value) {
      isListeningToWindow.value = false;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
    }

    cancelPendingHold();

    onDragEnd();
  }

  function beginDrag() {
    const pending = pendingDrag.value;
    if (!pending) return;

    pendingDrag.value = null;

    const { item, pointerId, target, clientX, clientY } = pending;

    draggingItem.value = item;
    activePointerId.value = pointerId;
    item.isDragging = true;
    item.hidden = false;
    initialPosition.value = { col: item.col, row: item.row };

    layoutHelpers.syncDraggingPosition(item, draggingPosition);
    dragViewport = viewport.value;
    pointerPosition = { x: clientX, y: clientY };

    // 以组件当前网格位置为起点，保留按住时组件与鼠标的相对位置。
    const pointer = getScrolledPointerPosition();
    pointerOffset = {
      x: pointer.x - layoutHelpers.horizontalOffset.value - draggingPosition.value.x,
      y: pointer.y - draggingPosition.value.y,
    };
    dragViewport?.addEventListener('scroll', updateDraggingPosition, { passive: true });

    captureTarget.value = null;
    if ('setPointerCapture' in target) {
      try {
        target.setPointerCapture(pointerId);
        captureTarget.value = target;
      } catch {
        captureTarget.value = null;
      }
    }

    clearHoldTimer();

    // 防止重复添加事件监听器
    if (!isListeningToWindow.value) {
      isListeningToWindow.value = true;
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', stopDragging);
      window.addEventListener('pointercancel', stopDragging);
    }
  }

  function handleItemPointerDown(item: GridItem, event: PointerEvent) {
    if (event.button !== 0) return;
    if (draggingItem.value) return;

    event.preventDefault();

    cancelPendingHold();

    pendingDrag.value = {
      item,
      pointerId: event.pointerId,
      target: event.currentTarget as HTMLElement,
      clientX: event.clientX,
      clientY: event.clientY,
    };

    holdTimerId.value = window.setTimeout(() => {
      holdTimerId.value = null;
      beginDrag();
    }, config.HOLD_DELAY_MS);
  }

  function handleItemPointerMove(event: PointerEvent) {
    if (draggingItem.value) return;
    const pending = pendingDrag.value;
    if (!pending) return;
    if (pending.pointerId !== event.pointerId) return;

    pending.clientX = event.clientX;
    pending.clientY = event.clientY;
  }

  function handleItemPointerUp(event: PointerEvent) {
    if (draggingItem.value) return;
    const pending = pendingDrag.value;
    if (!pending) return;
    if (pending.pointerId !== event.pointerId) return;
    cancelPendingHold();
  }

  function handleItemPointerCancel(event: PointerEvent) {
    if (draggingItem.value && activePointerId.value === event.pointerId) return;
    cancelPendingHold(event.pointerId);
  }

  function handleItemPointerLeave(event: PointerEvent) {
    if (draggingItem.value && activePointerId.value === event.pointerId) return;
    const pending = pendingDrag.value;
    if (!pending) return;
    if (pending.pointerId !== event.pointerId) return;
    cancelPendingHold();
  }

  function cleanup() {
    stopDragging();
    cancelPendingHold();
  }

  return {
    draggingItem,
    draggingPosition,
    handleItemPointerDown,
    handleItemPointerMove,
    handleItemPointerUp,
    handleItemPointerCancel,
    handleItemPointerLeave,
    stopDragging,
    cleanup,
  };
}
