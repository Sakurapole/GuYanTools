import { describe, expect, it } from 'vitest';
import { clearFloatingControl, locateWallCards } from './wallLocation';

const card = (x: number, y: number, width = 76, height = 76) => ({ x, y, width, height });
const origin = { x: 0, y: 0 };
const view = { width: 320, height: 240 };

describe('home wall location', () => {
  it('centers the largest visible group even far outside the original viewport', () => {
    const cards = [
      card(0, 0),
      card(80, 0),
      card(-50000, 12000),
      card(-49920, 12000),
      card(-50000, 12080, 156),
    ];
    expect(locateWallCards(cards, view, origin)).toEqual({ x: 50082, y: -11958 });
    expect(locateWallCards([...cards].reverse(), view, origin)).toEqual({ x: 50082, y: -11958 });
  });

  it('counts exact fits and variable spans without favoring a single large card', () => {
    const cards = [card(0, 0, 320, 240), card(800, 0, 244), card(1044, 0), card(800, 160, 156, 80)];
    expect(locateWallCards(cards, view, origin)).toEqual({ x: -800, y: 0 });
    expect(locateWallCards(cards, { width: 319, height: 240 }, origin)).toEqual({ x: -762, y: 0 });
  });

  it('prefers the closer equally populated region and is stable on repeated location', () => {
    const cards = [card(-600, 0), card(-520, 0), card(800, 0), card(880, 0)];
    const nearRight = locateWallCards(cards, view, { x: -1300, y: 0 });
    expect(nearRight).toEqual({ x: -718, y: 82 });
    expect(locateWallCards(cards, view, nearRight!)).toEqual(nearRight);
    expect(locateWallCards(cards, view, { x: 650, y: 0 })).toEqual({ x: 682, y: 82 });
  });

  it('handles empty categories, small windows and oversized cards', () => {
    expect(locateWallCards([], view, origin)).toBeUndefined();
    expect(locateWallCards([card(0, 0)], { width: 0, height: 200 }, origin)).toBeUndefined();
    expect(locateWallCards([card(-1000, 0, 500, 380)], view, origin)).toEqual({ x: 910, y: -70 });
  });

  it('keeps the target clear of the category control without moving a card out of frame', () => {
    const control = card(130, 100, 48, 48);
    const point = locateWallCards([card(0, 0)], view, origin, control)!;
    expect(
      point.y + 76 <= control.y || point.y >= 148 || point.x + 76 <= control.x || point.x >= 178
    ).toBe(true);
    expect(clearFloatingControl(origin, [card(0, 0, 320, 240)], view, control)).toEqual(origin);
  });

  it('matches an exhaustive search on small irregular layouts', () => {
    let seed = 135;
    const random = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    for (let i = 0; i < 70; i++) {
      const size = { width: 5 + random(8), height: 4 + random(7) };
      const cards = Array.from({ length: 12 }, () =>
        card(random(25) - 12, random(25) - 12, 1 + random(5), 1 + random(4))
      );
      const count = (x: number, y: number) =>
        cards.filter(
          (c) =>
            x + c.x >= 0 &&
            y + c.y >= 0 &&
            x + c.x + c.width <= size.width &&
            y + c.y + c.height <= size.height
        ).length;
      let best = 0;
      for (let x = -13; x <= 24; x++)
        for (let y = -13; y <= 22; y++) best = Math.max(best, count(x, y));
      const point = locateWallCards(cards, size, { x: random(200) - 100, y: random(200) - 100 })!;
      expect(count(point.x, point.y)).toBe(best);
    }
  });
});
