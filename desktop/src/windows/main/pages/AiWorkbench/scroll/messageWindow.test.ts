import { describe, it, expect } from 'vitest';
import { messageRange } from './messageWindow';
describe('workbench message window', () => {
  const items = Array.from({ length: 1000 }, (_, i) => ({
    id: String(i),
    top: 100 * i,
    bottom: 100 * (i + 1),
  }));
  it('preserves the measured total height with a bounded overscan', () => {
    for (const top of [0, 411, 30000, 82351, 99300]) {
      const r = messageRange(items, top, 700);
      expect(r.end - r.start).toBeLessThan(25);
      expect(r.before + (r.end - r.start) * 100 + r.after).toBe(100000);
      expect(items[r.start].top).toBeLessThanOrEqual(top);
      expect(items[r.end - 1].bottom).toBeGreaterThanOrEqual(top + 700);
    }
  });
  it('handles shortened and empty conversations', () => {
    expect(messageRange([], 50, 400)).toEqual({ start: 0, end: 0, before: 0, after: 0 });
    expect(messageRange(items.slice(0, 5), 1e5, 400).end).toBe(5);
    expect(messageRange(items, 1e6, 400).end).toBe(1000);
  });
});
