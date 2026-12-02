import { describe, expect, it } from 'vitest';
import {
  clearTaskSwitcherBackground,
  getTaskSwitcherBackgroundTarget,
  readTaskSwitcherBackgrounds,
  writeTaskSwitcherBackground,
} from './task_switcher_background';

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

describe('task switcher backgrounds', () => {
  it('routes full-screen modes to independent background settings and excludes stage manager', () => {
    expect(getTaskSwitcherBackgroundTarget('grid')).toBe('grid');
    expect(getTaskSwitcherBackgroundTarget('horizontal')).toBe('horizontal');
    expect(getTaskSwitcherBackgroundTarget('stage-manager')).toBeNull();
  });

  it('stores independent backgrounds for grid and horizontal modes', () => {
    const storage = createStorage();
    writeTaskSwitcherBackground(
      'grid',
      { type: 'color', color: '#123456', backgroundStyle: { opacity: 0.8 } },
      storage
    );
    writeTaskSwitcherBackground(
      'horizontal',
      { type: 'image', image: 'file:///wallpaper.png' },
      storage
    );

    expect(readTaskSwitcherBackgrounds(storage)).toEqual({
      grid: {
        type: 'color',
        color: '#123456',
        image: '',
        video: '',
        backgroundStyle: { opacity: 0.8 },
      },
      horizontal: {
        type: 'image',
        color: '',
        image: 'file:///wallpaper.png',
        video: '',
        backgroundStyle: {},
      },
    });
  });

  it('clears one mode without affecting the other', () => {
    const storage = createStorage();
    writeTaskSwitcherBackground('grid', { type: 'color', color: '#123456' }, storage);
    writeTaskSwitcherBackground(
      'horizontal',
      { type: 'video', video: 'file:///loop.webm' },
      storage
    );
    clearTaskSwitcherBackground('grid', storage);

    expect(readTaskSwitcherBackgrounds(storage)).toEqual({
      horizontal: {
        type: 'video',
        color: '',
        image: '',
        video: 'file:///loop.webm',
        backgroundStyle: {},
      },
    });
  });

  it('ignores invalid or unavailable persisted values', () => {
    const storage = createStorage();
    storage.setItem('guyantools.task-switcher.backgrounds', '{invalid');
    expect(readTaskSwitcherBackgrounds(storage)).toEqual({});
    expect(readTaskSwitcherBackgrounds({ getItem: () => null, setItem: () => {} })).toEqual({});
  });
});
