import { describe, expect, it } from 'vitest';
import type { KnowledgeTab } from './knowledge_tabs';
import {
  closeKnowledgeTab,
  openKnowledgeTab,
  setKnowledgeTabDirty,
  setKnowledgeTabZoom,
} from './knowledge_tabs';

function tab(id: string): KnowledgeTab {
  return {
    id,
    nodeId: id,
    title: id,
    pageType: 'markdown',
    dirty: false,
    imageZoom: 1,
    canvasZoom: 1,
  };
}

describe('knowledge tab state', () => {
  it('restores image and canvas zoom after a tab is closed and reopened', () => {
    const values = new Map<string, string>();
    globalThis.window = {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      },
    } as unknown as Window & typeof globalThis;
    const opened = openKnowledgeTab([], tab('page-a'));
    setKnowledgeTabZoom(opened.tabs, 'page-a', { imageZoom: 1.6, canvasZoom: 2.2 });
    const closed = closeKnowledgeTab(opened.tabs, 'page-a', 'page-a');
    const reopened = openKnowledgeTab(closed.tabs, tab('page-a'));

    expect(reopened.tabs[0]).toMatchObject({ imageZoom: 1.6, canvasZoom: 2.2 });
  });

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

  it('keeps image and canvas zoom values on the matching tab only', () => {
    const tabs = [tab('page-a'), tab('page-b')];

    expect(setKnowledgeTabZoom(tabs, 'page-b', { imageZoom: 1.4, canvasZoom: 1.8 })).toEqual([
      tabs[0],
      { ...tabs[1], imageZoom: 1.4, canvasZoom: 1.8 },
    ]);
  });
});
