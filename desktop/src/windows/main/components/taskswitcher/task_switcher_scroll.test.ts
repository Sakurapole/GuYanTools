import { describe, expect, it } from 'vitest';
import { getTaskSwitcherScrollTop } from './task_switcher_scroll';

describe('task switcher stage manager scroll target', () => {
  it('scrolls upward when the active card is above the viewport', () => {
    expect(
      getTaskSwitcherScrollTop({
        cardTop: 80,
        cardBottom: 180,
        viewportTop: 120,
        viewportBottom: 520,
        scrollTop: 300,
      })
    ).toBe(260);
  });

  it('scrolls downward when the active card is below the viewport', () => {
    expect(
      getTaskSwitcherScrollTop({
        cardTop: 560,
        cardBottom: 700,
        viewportTop: 120,
        viewportBottom: 520,
        scrollTop: 300,
      })
    ).toBe(480);
  });

  it('preserves the current position when the active card is visible', () => {
    expect(
      getTaskSwitcherScrollTop({
        cardTop: 180,
        cardBottom: 300,
        viewportTop: 120,
        viewportBottom: 520,
        scrollTop: 300,
      })
    ).toBe(300);
  });
});
