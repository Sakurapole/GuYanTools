import { describe, expect, it } from 'vitest';
import { shouldStartHorizontalTaskDrag } from './task_switcher_drag';

describe('task switcher horizontal drag', () => {
  it('does not capture pointer presses that start on a window card', () => {
    expect(
      shouldStartHorizontalTaskDrag({
        closest: (selector) => (selector.includes('.task-switcher__card') ? ({} as Element) : null),
      })
    ).toBe(false);
  });

  it('allows pointer capture from the empty carousel surface', () => {
    expect(shouldStartHorizontalTaskDrag({ closest: () => null })).toBe(true);
  });
});
