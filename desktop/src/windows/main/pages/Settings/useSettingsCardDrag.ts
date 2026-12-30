import { shallowRef, type Ref } from 'vue';
import type { SettingsCardRect } from './settingsCardLayout';

interface CardDrag {
  from: number;
  to: number;
  x: number;
  y: number;
}

interface DragOptions {
  viewport: Ref<HTMLElement | undefined>;
  rects: Readonly<Ref<SettingsCardRect[]>>;
  getOffset: () => { x: number; y: number };
  panTo: (x: number, y: number) => void;
  onDrop: (drop: CardDrag) => void;
}

export function useSettingsCardDrag(options: DragOptions) {
  const drag = shallowRef<CardDrag>();
  let press:
    | {
        pointerId: number;
        element: HTMLElement;
        index: number;
        x: number;
        y: number;
        gripX: number;
        gripY: number;
      }
    | undefined;
  let ignoreClick = false;
  let frame = 0;

  function start(event: PointerEvent, index: number) {
    if (press || event.button !== 0 || event.defaultPrevented) return;
    const element = event.currentTarget as HTMLElement;
    const bounds = element.getBoundingClientRect();
    ignoreClick = false;
    press = {
      pointerId: event.pointerId,
      element,
      index,
      x: event.clientX,
      y: event.clientY,
      gripX: event.clientX - bounds.left,
      gripY: event.clientY - bounds.top,
    };
    element.setPointerCapture?.(event.pointerId);
  }

  // Hit-test the original slots, never the animated location of the dragged card.
  function update(event: PointerEvent, scrolling: boolean) {
    const viewport = options.viewport.value;
    if (!press || !viewport) return;
    const { clientX, clientY } = event;
    const { left, top, right, bottom } = viewport.getBoundingClientRect();
    const offset = options.getOffset();
    // Panning changes the world point under the pointer, including in negative space.
    if (scrolling) {
      const edge = (distance: number) => Math.min(12, Math.max(0, (36 - distance) / 3));
      const dx = edge(clientX - left) - edge(right - clientX);
      const dy = edge(clientY - top) - edge(bottom - clientY);
      if (dx || dy) {
        offset.x += dx;
        offset.y += dy;
        options.panTo(offset.x, offset.y);
        frame = requestAnimationFrame(() => update(event, true));
      }
    }
    const x = clientX - left - offset.x;
    const y = clientY - top - offset.y;
    const from = press.index;
    const to = event.shiftKey
      ? -1
      : options.rects.value.findIndex(
          (rect, index) =>
            index !== from &&
            x >= rect.x &&
            x < rect.x + rect.width &&
            y >= rect.y &&
            y < rect.y + rect.height
        );
    drag.value = { from, to, x: Math.round(x - press.gripX), y: Math.round(y - press.gripY) };
  }

  function move(event: PointerEvent) {
    if (!press || event.pointerId !== press.pointerId) return;
    if (!drag.value && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6) return;
    ignoreClick = true;
    cancelAnimationFrame(frame);
    update(event, true);
  }

  function cancel() {
    cancelAnimationFrame(frame);
    const pointer = press;
    press = undefined;
    drag.value = undefined;
    if (pointer?.element.hasPointerCapture?.(pointer.pointerId)) {
      pointer.element.releasePointerCapture(pointer.pointerId);
    }
  }

  function finish(event: PointerEvent) {
    if (event.pointerId !== press?.pointerId) return;
    if (drag.value) {
      cancelAnimationFrame(frame);
      update(event, false);
      options.onDrop(drag.value);
    }
    cancel();
  }

  function canOpen(event: MouseEvent) {
    return event.detail === 0 || !ignoreClick;
  }

  return { drag, start, move, finish, cancel, canOpen };
}
