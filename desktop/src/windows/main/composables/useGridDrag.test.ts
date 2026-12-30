import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { ref } from 'vue';
import type { GridItem } from '../types/grid';
import { useGridDrag } from './useGridDrag';
import { useGridLayout } from './useGridLayout';

const HOLD_DELAY_MS = 200;

function dispatchPointer(target: EventTarget, type: string, clientX: number, clientY: number) {
  target.dispatchEvent(
    Object.assign(new MouseEvent(type, { clientX, clientY, cancelable: true }), { pointerId: 1 })
  );
}

function beginDrag() {
  vi.useFakeTimers();

  const viewport = document.createElement('div');
  const canvas = viewport.appendChild(document.createElement('div'));
  const target = canvas.appendChild(document.createElement('div'));
  viewport.scrollLeft = 39;
  viewport.scrollTop = 83;

  const viewportRef = ref(viewport);
  const layout = useGridLayout(viewportRef, ref(canvas), {
    FIXED_UNIT_SIZE: 36,
    MIN_UNIT_SIZE: 36,
    GRID_GAP: 4,
    GRID_PADDING: 4,
    HOLD_DELAY_MS,
    FIXED_COLUMNS: 10,
    MIN_VIEWPORT_WIDTH: 400,
    MIN_VIEWPORT_HEIGHT: 300,
    STORAGE_KEY: 'home-grid-test',
  });
  const item: GridItem = {
    id: 'widget',
    label: 'Widget',
    sourceType: 'builtin',
    widgetType: 'shortcut',
    col: 3,
    row: 4,
    colSpan: 2,
    rowSpan: 2,
    color: '',
    isDragging: false,
    preferredCol: 3,
    preferredRow: 4,
    priority: 0,
    hidden: false,
  };
  const onDragEnd = vi.fn();
  const drag = useGridDrag(
    viewportRef,
    { HOLD_DELAY_MS },
    {
      ...layout,
      findAvailablePosition: (_item, col, row) => ({ col, row }),
    },
    onDragEnd
  );
  onTestFinished(drag.cleanup);

  target.addEventListener('pointerdown', (event) => drag.handleItemPointerDown(item, event));
  dispatchPointer(target, 'pointerdown', 260, 300);
  vi.advanceTimersByTime(HOLD_DELAY_MS);

  return { viewport, item, drag, onDragEnd };
}

afterEach(() => vi.useRealTimers());

it('keeps the grabbed point under the pointer while the viewport scrolls on both axes', () => {
  const { viewport, drag } = beginDrag();
  expect(drag.draggingPosition.value).toEqual({ x: 80, y: 120 });

  viewport.scrollLeft = 79;
  viewport.scrollTop = 163;
  viewport.dispatchEvent(new Event('scroll'));
  expect(drag.draggingPosition.value).toEqual({ x: 120, y: 200 });

  dispatchPointer(window, 'pointermove', 272, 286);
  expect(drag.draggingPosition.value).toEqual({ x: 132, y: 186 });

  viewport.scrollLeft = 59;
  viewport.scrollTop = 203;
  viewport.dispatchEvent(new Event('scroll'));
  expect(drag.draggingPosition.value).toEqual({ x: 112, y: 226 });
});

it('snaps to the scrolled grid on release even if the scroll event is still pending', () => {
  const { viewport, item, drag, onDragEnd } = beginDrag();
  const removeListener = vi.spyOn(viewport, 'removeEventListener');
  viewport.scrollLeft = 119;
  viewport.scrollTop = 243;

  dispatchPointer(window, 'pointerup', 260, 300);

  expect(item).toMatchObject({
    col: 5,
    row: 8,
    preferredCol: 5,
    preferredRow: 8,
    isDragging: false,
  });
  expect(drag.draggingItem.value).toBeNull();
  expect(onDragEnd).toHaveBeenCalledOnce();
  expect(removeListener).toHaveBeenCalledWith('scroll', expect.any(Function));
});
