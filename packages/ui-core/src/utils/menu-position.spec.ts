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
