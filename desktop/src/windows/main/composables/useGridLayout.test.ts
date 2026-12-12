import { describe, expect, it } from 'vitest';
import type { GridItem } from '../types/grid';
import { getHorizontalGridOffset } from './useGridLayout';

function item(overrides: Partial<GridItem>): GridItem {
  return {
    id: 'item',
    label: 'Item',
    sourceType: 'builtin',
    widgetType: 'todo',
    col: 1,
    row: 1,
    colSpan: 1,
    rowSpan: 1,
    color: '#000000',
    isDragging: false,
    preferredCol: 1,
    preferredRow: 1,
    priority: 0,
    hidden: false,
    ...overrides,
  };
}

describe('getHorizontalGridOffset', () => {
  it('centers the visible component bounds in the viewport', () => {
    expect(getHorizontalGridOffset([item({ col: 1, colSpan: 3 })], 1000, 72, 8, 4)).toBe(384);
  });

  it('accounts for empty logical columns before the first visible component', () => {
    expect(getHorizontalGridOffset([item({ col: 4, colSpan: 2 })], 1000, 72, 8, 4)).toBe(184);
  });

  it('ignores hidden components and falls back to padding when empty', () => {
    expect(getHorizontalGridOffset([item({ hidden: true })], 1000, 72, 8, 4)).toBe(4);
  });

  it('keeps the grid anchored when the visible bounds are wider than the viewport', () => {
    expect(getHorizontalGridOffset([item({ colSpan: 20 })], 1000, 72, 8, 4)).toBe(4);
  });
});
