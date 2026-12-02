import type { KnowledgePageType } from '@/contracts/knowledge';

export interface KnowledgeTab {
  id: string;
  nodeId: string;
  title: string;
  pageType: KnowledgePageType;
  dirty: boolean;
  editorMountId?: string;
  embeddedEditor?: {
    pluginId: string;
    pageId: string;
    editorId: string;
    formatId: string;
    assetId: string;
  };
}

export interface KnowledgeTabOpenResult {
  tabs: KnowledgeTab[];
  activeTabId: string;
}

export interface KnowledgeTabCloseResult {
  tabs: KnowledgeTab[];
  activeTabId: string | null;
}

export function openKnowledgeTab(tabs: KnowledgeTab[], nextTab: KnowledgeTab): KnowledgeTabOpenResult {
  if (tabs.some((tab) => tab.id === nextTab.id)) {
    return { tabs, activeTabId: nextTab.id };
  }
  return { tabs: [...tabs, nextTab], activeTabId: nextTab.id };
}

export function closeKnowledgeTab(
  tabs: KnowledgeTab[],
  activeTabId: string | null,
  tabId: string
): KnowledgeTabCloseResult {
  const index = tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return { tabs, activeTabId };

  const nextTabs = tabs.filter((tab) => tab.id !== tabId);
  if (activeTabId !== tabId) return { tabs: nextTabs, activeTabId };

  return {
    tabs: nextTabs,
    activeTabId: nextTabs[index]?.id ?? nextTabs[index - 1]?.id ?? null,
  };
}

export function setKnowledgeTabDirty(
  tabs: KnowledgeTab[],
  tabId: string,
  dirty: boolean
): KnowledgeTab[] {
  return tabs.map((tab) => (tab.id === tabId ? { ...tab, dirty } : tab));
}
