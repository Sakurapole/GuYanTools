import { describe, expect, it } from 'vitest';
import {
  TASK_SWITCHER_MODES,
  getNextTaskSwitcherMode,
  readTaskSwitcherMode,
  writeTaskSwitcherMode,
} from './task_switcher_mode';

describe('task switcher mode', () => {
  function createStorage() {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
  }

  it('cycles through grid, horizontal, and stage-manager modes', () => {
    expect(TASK_SWITCHER_MODES).toEqual(['grid', 'horizontal', 'stage-manager']);
    expect(getNextTaskSwitcherMode('grid')).toBe('horizontal');
    expect(getNextTaskSwitcherMode('horizontal')).toBe('stage-manager');
    expect(getNextTaskSwitcherMode('stage-manager')).toBe('grid');
  });

  it('defaults invalid or unavailable saved values to grid mode', () => {
    const storage = createStorage();
    storage.setItem('guyantools.task-switcher.mode', 'unknown');
    expect(readTaskSwitcherMode(storage)).toBe('grid');
    expect(readTaskSwitcherMode()).toBe('grid');
  });

  it('persists valid mode changes and tolerates unavailable storage', () => {
    const storage = createStorage();
    writeTaskSwitcherMode('horizontal', storage);
    expect(storage.getItem('guyantools.task-switcher.mode')).toBe('horizontal');
    expect(() =>
      writeTaskSwitcherMode('stage-manager', {
        getItem: () => null,
        setItem: () => {
          throw new Error('storage blocked');
        },
      })
    ).not.toThrow();
  });
});
