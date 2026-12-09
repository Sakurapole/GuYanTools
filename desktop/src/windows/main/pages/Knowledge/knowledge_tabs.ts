import type { KnowledgePageType } from '@/contracts/knowledge';

export interface KnowledgeTab {
  id: string;
  nodeId: string;
  title: string;
  pageType: KnowledgePageType;
  dirty: boolean;
  imageZoom: number;
  canvasZoom: number;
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
  const saved = readKnowledgeTabZoom(nextTab.id);
  return {
    tabs: [
      ...tabs,
      {
        ...nextTab,
        imageZoom: saved?.imageZoom ?? nextTab.imageZoom,
        canvasZoom: saved?.canvasZoom ?? nextTab.canvasZoom,
      },
    ],
    activeTabId: nextTab.id,
  };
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

export function setKnowledgeTabZoom(
  tabs: KnowledgeTab[],
  tabId: string,
  patch: Partial<Pick<KnowledgeTab, 'imageZoom' | 'canvasZoom'>>
): KnowledgeTab[] {
  const nextTabs = tabs.map((tab) =>
    tab.id === tabId
      ? {
          ...tab,
          imageZoom: clampZoom(patch.imageZoom ?? tab.imageZoom),
          canvasZoom: clampZoom(patch.canvasZoom ?? tab.canvasZoom),
        }
      : tab
  );
  const updated = nextTabs.find((tab) => tab.id === tabId);
  if (updated) writeKnowledgeTabZoom(updated);
  return nextTabs;
}

const KNOWLEDGE_TAB_ZOOM_STORAGE_KEY = 'guyantools.knowledge-tab-zoom';

function clampZoom(value: number) {
  return Number.isFinite(value) ? Math.min(3, Math.max(0.5, value)) : 1;
}

function readKnowledgeTabZoomMap(): Record<string, { imageZoom: number; canvasZoom: number }> {
  try {
    const raw = window.localStorage.getItem(KNOWLEDGE_TAB_ZOOM_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function readKnowledgeTabZoom(
  tabId: string
): { imageZoom: number; canvasZoom: number } | null {
  const value = readKnowledgeTabZoomMap()[tabId];
  if (!value || typeof value !== 'object') return null;
  return {
    imageZoom: clampZoom(value.imageZoom),
    canvasZoom: clampZoom(value.canvasZoom),
  };
}

function writeKnowledgeTabZoom(tab: KnowledgeTab) {
  try {
    const values = readKnowledgeTabZoomMap();
    values[tab.id] = {
      imageZoom: clampZoom(tab.imageZoom),
      canvasZoom: clampZoom(tab.canvasZoom),
    };
    window.localStorage.setItem(KNOWLEDGE_TAB_ZOOM_STORAGE_KEY, JSON.stringify(values));
  } catch {
    // The tab keeps its current zoom for this session when storage is unavailable.
  }
}
