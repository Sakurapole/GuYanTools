export interface OpenedTaskTabLike {
  id: string;
  active: boolean;
}

export function initialOpenedTabIds<T extends OpenedTaskTabLike>(tabs: T[]): Set<string> {
  return new Set(tabs.filter((tab) => tab.active).map((tab) => tab.id));
}

export function getOpenedTaskTabs<T extends OpenedTaskTabLike>(
  tabs: T[],
  openedTabIds: ReadonlySet<string>,
  activationHistory: readonly string[] = []
): T[] {
  const openedTabs = tabs.filter((tab) => openedTabIds.has(tab.id));
  const tabById = new Map(openedTabs.map((tab) => [tab.id, tab]));
  const ordered: T[] = [];
  const addedIds = new Set<string>();

  const addTab = (tab: T | undefined) => {
    if (!tab || addedIds.has(tab.id)) return;
    addedIds.add(tab.id);
    ordered.push(tab);
  };

  addTab(openedTabs.find((tab) => tab.active));
  for (const tabId of [...activationHistory].reverse()) addTab(tabById.get(tabId));
  for (const tab of openedTabs) addTab(tab);

  return ordered;
}
