import { describe, expect, it } from 'vitest';
import {
  alignBounds,
  distributeBounds,
  findSnapGuides,
  type CanvasBounds,
} from './knowledge_canvas_geometry';

const bounds: CanvasBounds[] = [
  { id: 'a', minX: 10, minY: 10, maxX: 30, maxY: 30 },
  { id: 'b', minX: 50, minY: 20, maxX: 90, maxY: 60 },
  { id: 'c', minX: 120, minY: 40, maxX: 140, maxY: 80 },
];

describe('knowledge canvas geometry', () => {
  it('returns one delta per selected shape for every alignment command', () => {
    expect(alignBounds(bounds, 'left').get('b')?.dx).toBe(-40);
    expect(alignBounds(bounds, 'center-x').get('b')?.dx).toBe(5);
    expect(alignBounds(bounds, 'right').get('b')?.dx).toBe(50);
    expect(alignBounds(bounds, 'top').get('b')?.dy).toBe(-10);
    expect(alignBounds(bounds, 'center-y').get('b')?.dy).toBe(5);
    expect(alignBounds(bounds, 'bottom').get('b')?.dy).toBe(20);
  });

  it('distributes intermediate bounds horizontally and vertically', () => {
    const horizontal = distributeBounds(bounds, 'horizontal');
    const vertical = distributeBounds(bounds, 'vertical');

    expect(horizontal.get('b')?.dx).toBe(5);
    expect(vertical.get('b')?.dy).toBe(-5);
  });

  it('returns edge and center snap guides in page space', () => {
    const result = findSnapGuides(
      { id: 'active', minX: 48, minY: 18, maxX: 88, maxY: 58 }, bounds, 3
    );

    expect(result.dx).toBe(2);
    expect(result.dy).toBe(2);
    expect(result.guides.some((guide) => guide.axis === 'x')).toBe(true);
    expect(result.guides.some((guide) => guide.axis === 'y')).toBe(true);
  });
});
