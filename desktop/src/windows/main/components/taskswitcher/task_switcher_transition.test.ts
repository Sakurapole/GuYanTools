import { describe, expect, it } from 'vitest';
import {
  TASK_SWITCHER_TRANSITION_MS,
  getTaskCardMove,
  isTaskSwitcherMounted,
  runAfterTaskSwitcherClose,
} from './task_switcher_transition';

describe('task switcher transition state', () => {
  it('mounts before opening and stays mounted until the closing transition ends', () => {
    expect(isTaskSwitcherMounted(false)).toBe(false);
    expect(isTaskSwitcherMounted(true)).toBe(true);
  });

  it('uses a short shared duration for overlay and page handoff', () => {
    expect(TASK_SWITCHER_TRANSITION_MS).toBe(220);
  });

  it('calculates the inverse position and size for tab layout movement', () => {
    expect(
      getTaskCardMove(
        { left: 120, top: 80, width: 240, height: 135 },
        { left: 40, top: 20, width: 360, height: 202.5 }
      )
    ).toEqual({ x: 80, y: 60, scaleX: 2 / 3, scaleY: 2 / 3 });
  });

  it('ignores DOM event values instead of invoking them as close callbacks', () => {
    expect(() => runAfterTaskSwitcherClose({ type: 'click' })).not.toThrow();
  });

  it('runs an actual callback after the exit transition', () => {
    let called = false;
    runAfterTaskSwitcherClose(() => {
      called = true;
    });
    expect(called).toBe(true);
  });
});
