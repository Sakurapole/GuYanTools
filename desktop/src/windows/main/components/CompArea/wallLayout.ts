import type { GridItem, WidgetSpan } from '../../types/grid';

export type WallPoint = { col: number; row: number };
export type WallRect = WallPoint & WidgetSpan;
export interface WallSlot extends WallRect {
  item: GridItem;
}

export interface WallLayout {
  slots: WallSlot[];
}

export interface WallFocus {
  id: string;
  size: WidgetSpan;
}

export const WALL_INSET = 16;

export function wallRect(slot: WallRect, step: number, gap: number) {
  return {
    x: (slot.col - 1) * step + WALL_INSET,
    y: (slot.row - 1) * step + WALL_INSET,
    width: slot.colSpan * step - gap,
    height: slot.rowSpan * step - gap,
  };
}

export function overlaps(a: WallRect, b: WallRect) {
  return (
    a.col < b.col + b.colSpan &&
    b.col < a.col + a.colSpan &&
    a.row < b.row + b.rowSpan &&
    b.row < a.row + a.rowSpan
  );
}

/**
 * The nearest clear rectangle either shares an axis with the target or touches
 * the edge of a blocker. Check those coordinates instead of allocating a dense
 * grid across the user's empty space.
 */
export function findWallPosition(
  size: WidgetSpan,
  target: WallPoint,
  occupied: readonly WallRect[]
): WallPoint {
  const { colSpan, rowSpan } = size;
  const { col, row } = target;
  const fits = (x: number, y: number) => {
    const rect = { col: x, row: y, colSpan, rowSpan };
    return !occupied.some((slot) => overlaps(rect, slot));
  };
  if (fits(col, row)) return { col, row };

  const xs = new Set([col]);
  const ys = new Set([row]);
  for (const slot of occupied) {
    xs.add(slot.col - colSpan);
    xs.add(slot.col + slot.colSpan);
    ys.add(slot.row - rowSpan);
    ys.add(slot.row + slot.rowSpan);
  }
  const candidates = (values: Set<number>, center: number) =>
    [...values].sort((a, b) => Math.abs(a - center) - Math.abs(b - center) || b - a);
  const xValues = candidates(xs, col);
  let best: WallPoint | undefined;
  let distance = Infinity;
  for (const y of candidates(ys, row)) {
    const dy = (y - row) ** 2;
    if (dy >= distance) break;
    for (const x of xValues) {
      const next = dy + (x - col) ** 2;
      if (next >= distance) break;
      if (fits(x, y)) {
        best = { col: x, row: y };
        distance = next;
        break;
      }
    }
  }
  // The right edge of the rightmost blocker is always available.
  return best ?? target;
}

/**
 * Adapt the music wall's focused-slot pass and infinite world coordinates
 * to user-owned coordinates. Reserve unaffected cards before moving conflicts.
 * Nothing in this projection may mutate the persisted items, even on resize.
 */
export function buildInfiniteWall(items: readonly GridItem[], focus?: WallFocus): WallLayout {
  const slots: WallSlot[] = [];
  for (const item of items) {
    if (item.hidden) continue;
    const col = item.preferredCol ?? item.col;
    const row = item.preferredRow ?? item.row;
    const { colSpan, rowSpan } = item;
    slots.push({ item, col, row, colSpan, rowSpan });
  }

  const occupied: WallSlot[] = [];
  const displaced: WallSlot[] = [];
  const reflow = (ordered: WallSlot[]) => {
    for (const slot of ordered) {
      if (occupied.some((other) => overlaps(slot, other))) displaced.push(slot);
      else occupied.push(slot);
    }
    for (const slot of displaced) {
      Object.assign(slot, findWallPosition(slot, slot, occupied));
      occupied.push(slot);
    }
    displaced.length = 0;
  };

  reflow([...slots].sort((a, b) => a.item.priority - b.item.priority));
  const selected = focus && slots.find((slot) => slot.item.id === focus.id);
  if (selected && focus) {
    const { colSpan, rowSpan } = focus.size;
    // Keep the original top-left pixel under the pointer whenever possible.
    selected.colSpan = colSpan;
    selected.rowSpan = rowSpan;
    occupied.length = 0;
    occupied.push(selected);
    reflow(slots.filter((slot) => slot !== selected));
  }
  return { slots };
}
