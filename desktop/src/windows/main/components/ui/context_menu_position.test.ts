import { describe, expect, it } from 'vitest';
import { computeContextMenuPosition } from './context_menu_position';

describe('computeContextMenuPosition', () => {
  it('opens a nested menu to the left and aligns it above near the bottom-right edge', () => {
    expect(
      computeContextMenuPosition(
        { left: 396, right: 396, top: 254, bottom: 254 },
        { width: 180, height: 140 },
        { width: 400, height: 300 },
        { horizontal: 'right', vertical: 'bottom', margin: 10 }
      )
    ).toEqual({ x: 210, y: 114, horizontal: 'left', vertical: 'top' });
  });

  it('uses right and bottom placement when both fit', () => {
    expect(
      computeContextMenuPosition(
        { left: 30, right: 60, top: 40, bottom: 70 },
        { width: 180, height: 140 },
        { width: 400, height: 300 },
        { horizontal: 'right', vertical: 'bottom', gap: 6, margin: 10 }
      )
    ).toEqual({ x: 66, y: 76, horizontal: 'right', vertical: 'bottom' });
  });
});
