import { describe, expect, it } from 'vitest';
import { getOpenedTaskTabs, initialOpenedTabIds } from './opened_tabs';

const tabs = [
  { id: 'home', active: true },
  { id: 'terminal', active: false },
  { id: 'runtime-1', active: false },
];

describe('opened task tabs', () => {
  it('starts a session with only the active home tab opened', () => {
    expect(initialOpenedTabIds(tabs)).toEqual(new Set(['home']));
  });

  it('returns only tabs opened during the current session', () => {
    expect(getOpenedTaskTabs(tabs, new Set(['home', 'runtime-1']))).toEqual([tabs[0], tabs[2]]);
  });

  it('puts the active tab first and then sorts tabs by most recent activation', () => {
    const openTabs = [
      { id: 'home', active: false },
      { id: 'terminal', active: true },
      { id: 'settings', active: false },
      { id: 'runtime-1', active: false },
    ];

    expect(
      getOpenedTaskTabs(openTabs, new Set(openTabs.map((tab) => tab.id)), [
        'home',
        'settings',
        'terminal',
      ]).map((tab) => tab.id)
    ).toEqual(['terminal', 'settings', 'home', 'runtime-1']);
  });

  it('keeps tabs with no activation history in their original relative order', () => {
    const openTabs = [
      { id: 'home', active: false },
      { id: 'terminal', active: false },
      { id: 'settings', active: false },
    ];

    expect(
      getOpenedTaskTabs(openTabs, new Set(openTabs.map((tab) => tab.id)), ['terminal']).map(
        (tab) => tab.id
      )
    ).toEqual(['terminal', 'home', 'settings']);
  });
});
