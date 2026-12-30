import { describe, expect, it } from 'vitest';
import { BENTO_SPAN_AREA, buildBentoWalls } from './bentoLayout';

function makeItems(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `item-${index + 1}`,
    title: `Playlist ${index + 1}`,
  }));
}

describe('buildBentoWalls', () => {
  it('returns empty walls when no items exist', () => {
    expect(buildBentoWalls([])).toEqual({ left: [], right: [] });
  });

  it('repeats sparse items to fill both walls with unique render keys', () => {
    const { left, right } = buildBentoWalls(makeItems(2), {
      targetCellsPerSide: 20,
      repeatWhenSparse: true,
    });
    const leftArea = left.reduce((sum, entry) => sum + BENTO_SPAN_AREA[entry.span], 0);
    const rightArea = right.reduce((sum, entry) => sum + BENTO_SPAN_AREA[entry.span], 0);
    expect(leftArea).toBeGreaterThanOrEqual(20);
    expect(rightArea).toBeGreaterThanOrEqual(20);

    const keys = [...left, ...right].map((entry) => entry.renderKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('respects finite wall mode without duplicating items', () => {
    const { left, right } = buildBentoWalls(makeItems(5), {
      targetCellsPerSide: 28,
      repeatWhenSparse: false,
    });
    expect(left.length + right.length).toBe(5);
    expect([...left, ...right].every((entry) => entry.copyIndex === 0)).toBe(true);
  });

  it('supports uniform square tiles for playlist detail song walls', () => {
    const { left, right } = buildBentoWalls(makeItems(3), {
      targetCellsPerSide: 12,
      repeatWhenSparse: true,
      uniformSquare: true,
    });
    expect(left.length).toBeGreaterThanOrEqual(12);
    expect(right.length).toBeGreaterThanOrEqual(12);
    expect([...left, ...right].every((entry) => entry.span === '1x1')).toBe(true);
  });
});
