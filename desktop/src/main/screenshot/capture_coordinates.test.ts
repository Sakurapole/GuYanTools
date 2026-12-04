import { describe, expect, it } from 'vitest';
import { rectFromPhysicalPoints } from './capture';

describe('native screenshot physical coordinate conversion', () => {
  it('builds a physical rectangle across negative coordinates and reversed points', () => {
    expect(rectFromPhysicalPoints({ x: -2880, y: 120 }, { x: -1800, y: 900 })).toEqual({
      x: -2880,
      y: 120,
      width: 1080,
      height: 780,
    });
    expect(rectFromPhysicalPoints({ x: 800, y: 600 }, { x: 100, y: 20 })).toEqual({
      x: 100,
      y: 20,
      width: 700,
      height: 580,
    });
  });
});
