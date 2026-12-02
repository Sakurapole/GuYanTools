import { describe, expect, it } from 'vitest';
import type { KnowledgeTab } from './knowledge_tabs';
import { closeKnowledgeTab, openKnowledgeTab, setKnowledgeTabDirty } from './knowledge_tabs';

function tab(id: string): KnowledgeTab {
  return { id, nodeId: id, title: id, pageType: 'markdown', dirty: false };
}

describe('knowledge tab state', () => {
  it('opens a page once and focuses the existing tab on repeated opens', () => {
    const first = openKnowledgeTab([], tab('page-a'));
    const repeated = openKnowledgeTab(first.tabs, { ...tab('page-a'), title: 'Renamed' });

    expect(first.tabs).toHaveLength(1);
    expect(repeated.tabs).toBe(first.tabs);
    expect(repeated.activeTabId).toBe('page-a');
    expect(repeated.tabs[0]?.title).toBe('page-a');
  });

  it('appends a new page without changing the order of existing tabs', () => {
    const first = openKnowledgeTab([], tab('page-a'));
    const second = openKnowledgeTab(first.tabs, tab('page-b'));

    expect(second.tabs.map((item) => item.id)).toEqual(['page-a', 'page-b']);
    expect(second.activeTabId).toBe('page-b');
  });

  it('keeps the active tab when a different tab is closed', () => {
    const tabs = [tab('page-a'), tab('page-b'), tab('page-c')];

    expect(closeKnowledgeTab(tabs, 'page-c', 'page-a')).toEqual({
      tabs: [tabs[1], tabs[2]],
      activeTabId: 'page-c',
    });
  });

  it('activates the right neighbor when the active tab closes', () => {
    const tabs = [tab('page-a'), tab('page-b'), tab('page-c')];

    expect(closeKnowledgeTab(tabs, 'page-b', 'page-b')).toEqual({
      tabs: [tabs[0], tabs[2]],
      activeTabId: 'page-c',
    });
  });

  it('activates the left neighbor when the last tab closes', () => {
    const tabs = [tab('page-a'), tab('page-b')];

    expect(closeKnowledgeTab(tabs, 'page-b', 'page-b')).toEqual({
      tabs: [tabs[0]],
      activeTabId: 'page-a',
    });
  });

  it('returns no active tab when the last tab closes', () => {
    expect(closeKnowledgeTab([tab('page-a')], 'page-a', 'page-a')).toEqual({
      tabs: [],
      activeTabId: null,
    });
  });

  it('updates dirty state on only the requested tab', () => {
    const tabs = [tab('page-a'), tab('page-b')];

    expect(setKnowledgeTabDirty(tabs, 'page-b', true)).toEqual([
      tabs[0],
      { ...tabs[1], dirty: true },
    ]);
    expect(tabs[1]?.dirty).toBe(false);
  });
});
