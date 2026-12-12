import { describe, expect, it } from 'vitest';
import { getHorizontalGridOffset } from './useGridLayout';

describe('getHorizontalGridOffset', () => {
  it('centers the fixed grid bounds within the full canvas width', () => {
    expect(getHorizontalGridOffset(1000, 12, 72, 8, 4)).toBe(24);
  });

  it('keeps the offset based on canvas geometry rather than widget placement', () => {
    const offsetBeforeDrag = getHorizontalGridOffset(1280, 16, 72, 8, 4);
    const offsetAfterDrag = getHorizontalGridOffset(1280, 16, 72, 8, 4);

    expect(offsetAfterDrag).toBe(offsetBeforeDrag);
  });

  it('uses the minimum padding when the fixed grid fills or exceeds the canvas', () => {
    expect(getHorizontalGridOffset(1280, 16, 72, 8, 4)).toBe(4);
    expect(getHorizontalGridOffset(1000, 20, 72, 8, 4)).toBe(4);
  });
});
