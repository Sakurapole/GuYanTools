import { computed, onBeforeUnmount, onDeactivated, ref, watch, type Ref } from 'vue';

interface Position {
  x: number;
  y: number;
}

const threshold = 6;
const clamp = (ratio: number) => Math.min(1, Math.max(0, ratio));

function savedPosition(key: string): Position | undefined {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (
      value &&
      typeof value === 'object' &&
      'x' in value &&
      'y' in value &&
      typeof value.x === 'number' &&
      Number.isFinite(value.x) &&
      typeof value.y === 'number' &&
      Number.isFinite(value.y)
    ) {
      return { x: clamp(value.x), y: clamp(value.y) };
    }
  } catch {
    /* Storage may be disabled or contain an older value. */
  }
  return undefined;
}

// The percentages describe the available travel of the entire button. CSS
// recalculates them with the Home container when the window or zoom changes.
export function useCategoryDrag(
  anchor: Ref<HTMLElement | undefined>,
  profileKey: () => string,
  open: Ref<boolean>,
  dragging: Ref<boolean>
) {
  const key = computed(() => 'home-category-anchor:' + profileKey());
  const position = ref<Position>();
  const style = computed(() => {
    if (!position.value) return undefined;
    const x = position.value.x * 100;
    const y = position.value.y * 100;
    return { left: x + '%', top: y + '%', bottom: 'auto', transform: `translate(${-x}%, ${-y}%)` };
  });
  let gesture:
    | {
        pointerId: number;
        button: HTMLElement;
        start: Position;
        grip: Position;
        before?: Position;
        moved: boolean;
      }
    | undefined;
  let suppressClick = false;

  function begin(event: PointerEvent) {
    if (gesture || open.value || event.button !== 0 || !anchor.value) return;
    const button = event.currentTarget as HTMLElement;
    const rect = anchor.value.getBoundingClientRect();
    suppressClick = false;
    gesture = {
      pointerId: event.pointerId,
      button,
      start: { x: event.clientX, y: event.clientY },
      grip: { x: event.clientX - rect.left, y: event.clientY - rect.top },
      before: position.value,
      moved: false,
    };
    try {
      button.setPointerCapture?.(event.pointerId);
    } catch {
      /* window listeners remain active */
    }
    button.addEventListener('lostpointercapture', cancelPointer);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', cancelPointer, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
  }

  function move(event: PointerEvent) {
    const node = anchor.value;
    const parent = node?.parentElement;
    if (!gesture || gesture.pointerId !== event.pointerId || !node || !parent) return;
    const { start, grip } = gesture;
    if (!gesture.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < threshold)
      return;
    gesture.moved = true;
    dragging.value = true;
    suppressClick = true;
    event.preventDefault();
    const bounds = parent.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    position.value = {
      x: clamp((event.clientX - bounds.left - grip.x) / Math.max(1, bounds.width - rect.width)),
      y: clamp((event.clientY - bounds.top - grip.y) / Math.max(1, bounds.height - rect.height)),
    };
  }

  function finish(event: PointerEvent) {
    if (gesture?.pointerId !== event.pointerId) return;
    move(event);
    if (gesture.moved && position.value) {
      try {
        localStorage.setItem(key.value, JSON.stringify(position.value));
      } catch {
        /* Keep the session position if persistence is unavailable. */
      }
    }
    release();
  }

  function cancelPointer(event: PointerEvent) {
    if (gesture?.pointerId === event.pointerId) cancel();
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !gesture) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = true;
    cancel();
  }

  function cancel() {
    if (gesture) position.value = gesture.before;
    release();
  }

  function release() {
    if (!gesture) return;
    const { button, pointerId } = gesture;
    gesture = undefined;
    dragging.value = false;
    button.removeEventListener('lostpointercapture', cancelPointer);
    if (button.hasPointerCapture?.(pointerId)) button.releasePointerCapture(pointerId);
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', finish, true);
    window.removeEventListener('pointercancel', cancelPointer, true);
    window.removeEventListener('keydown', escape, true);
    window.removeEventListener('blur', cancel);
  }

  function shouldOpen(event: MouseEvent) {
    if (!suppressClick || event.detail === 0) return true;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
    return false;
  }

  watch(
    key,
    (next) => {
      cancel();
      position.value = savedPosition(next);
    },
    { immediate: true }
  );
  onDeactivated(cancel);
  onBeforeUnmount(cancel);
  return { style, begin, shouldOpen };
}
