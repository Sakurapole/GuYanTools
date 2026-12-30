import { onBeforeUnmount, onDeactivated, shallowRef, type Ref } from 'vue';
import type { GridItem } from '../../types/grid';
import {
  findWallPosition,
  WALL_INSET,
  wallRect,
  type WallLayout,
  type WallPoint,
  type WallSlot,
} from './wallLayout';
import { isWidgetControl } from './widgetPointer';

interface WallDragOptions {
  viewport: Ref<HTMLElement | undefined>;
  layout: Readonly<Ref<WallLayout>>;
  step: number;
  gap: number;
  getOffset: () => { x: number; y: number };
  moveCanvas: (x: number, y: number) => void;
  onStart: () => void;
  onDrop: (item: GridItem, point: WallPoint) => void;
}

interface Drag {
  slot: WallSlot;
  x: number;
  y: number;
  target: WallPoint;
}

export function useWallDrag(options: WallDragOptions) {
  const { step, gap, viewport, layout, getOffset } = options;
  const drag = shallowRef<Drag>();
  let pending:
    | {
        pointerId: number;
        element: HTMLElement;
        slot: WallSlot;
        startX: number;
        startY: number;
        gripX: number;
        gripY: number;
      }
    | undefined;
  let frame = 0;
  let clientX = 0;
  let clientY = 0;
  let suppressClick = false;

  function start(item: GridItem, event: PointerEvent) {
    if (event.button !== 0 || pending || event.defaultPrevented) return;
    // The music artwork is itself a link. A tap opens it, a drag moves the widget.
    const surface = (event.target as Element).closest('[data-widget-drag-surface]');
    if (!surface && isWidgetControl(event)) return;
    const slot = layout.value.slots.find((entry) => entry.item.id === item.id);
    if (!slot) return;
    const element = event.currentTarget as HTMLElement;
    const box = element.getBoundingClientRect();
    const size = wallRect(slot, step, gap);
    pending = {
      pointerId: event.pointerId,
      element,
      slot,
      startX: event.clientX,
      startY: event.clientY,
      gripX: ((event.clientX - box.left) * size.width) / Math.max(1, box.width),
      gripY: ((event.clientY - box.top) * size.height) / Math.max(1, box.height),
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', cancelPointer, true);
    window.addEventListener('blur', cancel);
  }

  function move(event: PointerEvent) {
    if (!pending || event.pointerId !== pending.pointerId) return;
    clientX = event.clientX;
    clientY = event.clientY;
    if (!drag.value) {
      if (Math.hypot(clientX - pending.startX, clientY - pending.startY) < 6) return;
      options.onStart();
      // Window listeners also cover detached/synthetic pointers without capture.
      try {
        pending.element.setPointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
      update();
    } else if (!frame) {
      frame = requestAnimationFrame(() => update());
    }
    event.preventDefault();
  }

  function update(released = false) {
    frame = 0;
    const view = viewport.value;
    if (!pending || !view) return;
    const { slot, gripX, gripY } = pending;
    const bounds = view.getBoundingClientRect();
    const xInView = clientX - bounds.left;
    const yInView = clientY - bounds.top;
    const offset = getOffset();
    const x = xInView - gripX - offset.x - WALL_INSET;
    const y = yInView - gripY - offset.y - WALL_INSET;
    const target = findWallPosition(
      slot,
      { col: Math.round(x / step) + 1, row: Math.round(y / step) + 1 },
      layout.value.slots.filter((other) => other.item.id !== slot.item.id)
    );
    drag.value = { slot, x: x + WALL_INSET, y: y + WALL_INSET, target };

    if (released) return;
    // Continue panning at the edge, keeping the same point under the pointer.
    const edge = (p: number, length: number) =>
      Math.max(
        -14,
        Math.min(14, p < 32 ? (32 - p) / 3 : p > length - 32 ? (length - 32 - p) / 3 : 0)
      );
    const dx = edge(xInView, bounds.width);
    const dy = edge(yInView, bounds.height);
    if (!dx && !dy) return;
    options.moveCanvas(offset.x + dx, offset.y + dy);
    const next = getOffset();
    if (next.x !== offset.x || next.y !== offset.y) frame = requestAnimationFrame(() => update());
  }

  function finish(event: PointerEvent) {
    if (event.pointerId !== pending?.pointerId) return;
    if (drag.value) {
      clientX = event.clientX;
      clientY = event.clientY;
      cancelAnimationFrame(frame);
      update(true);
      const { slot, target } = drag.value;
      if (target.col !== slot.col || target.row !== slot.row) options.onDrop(slot.item, target);
    }
    cancel();
  }

  function cancelPointer(event: PointerEvent) {
    if (event.pointerId === pending?.pointerId) cancel();
  }

  function cancel() {
    if (drag.value) suppressClick = true;
    if (pending?.element.hasPointerCapture?.(pending.pointerId)) {
      pending.element.releasePointerCapture(pending.pointerId);
    }
    cancelAnimationFrame(frame);
    frame = 0;
    pending = undefined;
    drag.value = undefined;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', finish, true);
    window.removeEventListener('pointercancel', cancelPointer, true);
    window.removeEventListener('blur', cancel);
  }

  function resetClick() {
    suppressClick = false;
  }

  function guardClick(event: MouseEvent) {
    if (!suppressClick || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
  }

  onBeforeUnmount(cancel);
  onDeactivated(cancel);
  return { drag, start, cancel, guardClick, resetClick };
}
