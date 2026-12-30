import { describe, expect, it } from 'vitest';
import { getWidgetFocusSize } from '../../widgets/home/registry';
import type { GridItem } from '../../types/grid';
import { buildInfiniteWall, findWallPosition, overlaps, wallRect } from './wallLayout';

function card(id: string, col: number, row: number, colSpan = 2, rowSpan = 2): GridItem {
  return {
    id,
    label: id,
    widgetType: 'date',
    sourceType: 'builtin',
    col,
    row,
    preferredCol: col,
    preferredRow: row,
    colSpan,
    rowSpan,
    priority: 1,
    color: '#185396',
    isDragging: false,
    hidden: false,
  };
}

describe('infinite home wall', () => {
  it('preserves holes, arbitrary spans, offscreen coordinates and hidden cards without generating copies', () => {
    const items = [
      card('start', 1, 1, 1, 2),
      card('end', 22, 9, 7, 4),
      { ...card('preferred', 2, 1), preferredCol: 10 },
      { ...card('hidden', 40, 60), hidden: true },
    ];
    const wall = buildInfiniteWall(items);
    expect(wall.slots.map((s) => [s.item.id, s.col, s.row])).toEqual([
      ['start', 1, 1],
      ['end', 22, 9],
      ['preferred', 10, 1],
    ]);
    expect(wallRect(wall.slots[1], 80, 4)).toEqual({ x: 1696, y: 656, width: 556, height: 316 });
  });

  it('keeps the focused card at the edge and moves only conflicting neighbors, without changing the stored layout', () => {
    const data = [card('a', 1, 1), card('b', 3, 1), card('safe', 8, 2), card('c', 1, 4)];
    const before = structuredClone(data);
    const size = getWidgetFocusSize(data[0])!;
    const wall = buildInfiniteWall(data, { id: 'a', size });
    expect(wall.slots[0]).toMatchObject({ col: 1, row: 1, colSpan: 5, rowSpan: 4 });
    expect(wall.slots[2]).toMatchObject({ col: 8, row: 2 });
    for (const slot of wall.slots) {
      expect(wall.slots.filter((other) => overlaps(slot, other))).toEqual([slot]);
    }
    expect(data).toEqual(before);
    expect(buildInfiniteWall(data)).toEqual(buildInfiniteWall(before));
  });

  it('keeps the display size per renderer and does not shrink large or fixed plugin cards', () => {
    expect(getWidgetFocusSize(card('a', 1, 1, 9, 2))).toEqual({ colSpan: 9, rowSpan: 4 });
    expect(getWidgetFocusSize(card('a', 1, 1, 9, 7))).toBeUndefined();
    expect(getWidgetFocusSize({ widgetType: 'plugin', colSpan: 2, rowSpan: 2 })).toBeUndefined();
    expect(getWidgetFocusSize({ widgetType: 'shortcut', colSpan: 1, rowSpan: 1 })).toEqual({
      colSpan: 3,
      rowSpan: 2,
    });
    expect(getWidgetFocusSize({ widgetType: 'todo', colSpan: 1, rowSpan: 1 })).toEqual({
      colSpan: 5,
      rowSpan: 5,
    });
  });

  it('resolves a responsive size collision without moving other free cards or overwriting preferred positions', () => {
    const cards = [card('first', 1, 1, 4, 3), card('second', 3, 1), card('free', 5, 1)];
    const next = buildInfiniteWall(cards);
    expect(next.slots[2]).toMatchObject({ col: 5, row: 1 });
    expect(next.slots[1]).toMatchObject({ col: 3, row: -1 });
    cards[0].colSpan = 2;
    expect(buildInfiniteWall(cards).slots[1]).toMatchObject({ col: 3, row: 1 });
  });

  it('uses zero and negative positions even far outside the original viewport', () => {
    const data = [card('a', 0, -2), card('b', -820, 0), card('c', 12000, -251)];
    const wall = buildInfiniteWall(data);
    expect(wall.slots.map(({ col, row }) => [col, row])).toEqual([
      [0, -2],
      [-820, 0],
      [12000, -251],
    ]);
    expect(wallRect(wall.slots[0], 80, 4)).toMatchObject({ x: -64, y: -224 });
    expect(findWallPosition(data[0], { col: -173, row: 0 }, wall.slots)).toEqual({
      col: -173,
      row: 0,
    });
  });

  it('chooses the closest fitting rectangle even with gaps between mismatched sizes', () => {
    const blocked = [card('a', 2, 2, 3, 3), card('b', 6, 1, 1, 5), card('c', 4, 6, 4, 1)];
    for (const size of [
      { colSpan: 2, rowSpan: 1 },
      { colSpan: 3, rowSpan: 2 },
      { colSpan: 1, rowSpan: 3 },
    ]) {
      const points = Array.from({ length: 64 }, (_, i) => ({
        col: (i % 8) + 1,
        row: Math.floor(i / 8) + 1,
      })).filter((p) => p.col + size.colSpan <= 9 && p.row + size.rowSpan <= 9);
      const valid = Array.from({ length: 18 * 18 }, (_, i) => ({
        col: (i % 18) - 4,
        row: Math.floor(i / 18) - 4,
      })).filter((p) => !blocked.some((slot) => overlaps(slot, { ...size, ...p })));
      for (const target of points) {
        const distance = (point: { col: number; row: number }) =>
          Math.hypot(target.col - point.col, target.row - point.row);
        const nearest = findWallPosition(size, target, blocked);
        expect(valid).toContainEqual(nearest);
        expect(distance(nearest)).toBe(Math.min(...valid.map(distance)));
      }
    }
  });
});
