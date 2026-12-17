import { describe, expect, it } from 'vitest';
import { computeMenuPosition } from './overlay-controller';

describe('computeMenuPosition', () => {
  it('flips a point-anchored menu left and above near the bottom-right edge', () => {
    expect(
      computeMenuPosition(
        { left: 390, right: 390, top: 290, bottom: 290 },
        { width: 180, height: 140 },
        { width: 400, height: 300 }
      )
    ).toEqual({ x: 210, y: 150, horizontal: 'left', vertical: 'top' });
  });

  it('keeps the default right and bottom placement near the top-left edge', () => {
    expect(
      computeMenuPosition(
        { left: 12, right: 12, top: 16, bottom: 16 },
        { width: 180, height: 140 },
        { width: 400, height: 300 }
      )
    ).toEqual({ x: 12, y: 16, horizontal: 'right', vertical: 'bottom' });
  });

  it('aligns side menus with their row, flipping at the right and bottom edges', () => {
    const size = { width: 120, height: 90 };
    const viewport = { width: 400, height: 300 };
    const row = { left: 40, right: 160, top: 30, bottom: 60 };
    expect(computeMenuPosition(row, size, viewport, { alignToRow: true })).toEqual({
      x: 160,
      y: 30,
      horizontal: 'right',
      vertical: 'bottom',
    });
    expect(
      computeMenuPosition({ left: 240, right: 360, top: 250, bottom: 280 }, size, viewport, {
        alignToRow: true,
      })
    ).toEqual({ x: 120, y: 190, horizontal: 'left', vertical: 'top' });
  });

  it('continues on the left when a deeper branch has space on both sides', () => {
    expect(
      computeMenuPosition(
        { left: 240, right: 340, top: 100, bottom: 130 },
        { width: 90, height: 70 },
        { width: 480, height: 320 },
        { alignToRow: true, horizontal: 'left' }
      )
    ).toEqual({ x: 150, y: 100, horizontal: 'left', vertical: 'bottom' });
  });

  it('clamps oversized menus inside the viewport margin', () => {
    expect(
      computeMenuPosition(
        { left: 390, right: 390, top: 290, bottom: 290 },
        { width: 500, height: 400 },
        { width: 400, height: 300 }
      )
    ).toEqual({ x: 10, y: 10, horizontal: 'left', vertical: 'top' });
  });
});
