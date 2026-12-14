import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TASK_SWITCHER_TRANSITION_MS,
  getTaskCardMove,
  isTaskSwitcherMounted,
  runAfterTaskSwitcherClose,
} from './task_switcher_transition';

describe('task switcher transition state', () => {
  it('rotates between stage-manager lists with a reduced-motion fallback', () => {
    const component = readFileSync(
      resolve(process.cwd(), 'src/windows/main/components/taskswitcher/TaskSwitcher.vue'),
      'utf8'
    );
    const styles = readFileSync(
      resolve(process.cwd(), 'src/windows/main/components/taskswitcher/task_switcher.scss'),
      'utf8'
    );

    expect(component.replace(/\s+/g, ' ')).toContain(
      '<Transition name="task-switcher__rail-switch" mode="out-in"'
    );
    expect(component).toContain('key="entries"');
    expect(component).toContain('key="tasks"');
    expect(styles).toContain('.task-switcher__rail-switch-enter-from');
    expect(styles).toContain('rotateY(-180deg)');
    expect(styles).toContain('rotateY(180deg)');
    expect(styles).not.toContain('rotateY(-360deg)');
    expect(styles).not.toContain('rotateY(360deg)');
    expect(styles).toContain('.task-switcher__rail-switch-enter-active');
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('mounts before opening and stays mounted until the closing transition ends', () => {
    expect(isTaskSwitcherMounted(false)).toBe(false);
    expect(isTaskSwitcherMounted(true)).toBe(true);
  });

  it('opens a host overlay synchronously without waiting for an animation frame', () => {
    const component = readFileSync(
      resolve(process.cwd(), 'src/windows/main/components/taskswitcher/TaskSwitcher.vue'),
      'utf8'
    );

    expect(component).toMatch(/if \(props\.overlayControlled\) \{\s*open\.value = true;\s*return;\s*\}/);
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
