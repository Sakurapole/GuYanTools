import {
  KNOWLEDGE_CANVAS_TOOL_GROUPS,
  type KnowledgeCanvasToolGroup,
} from './knowledge_canvas_tools';

const storageKey = 'knowledge.canvas.toolGroupOrder';

export type KnowledgeCanvasToolGroupPlacement = 'before' | 'after';

export function loadKnowledgeCanvasToolOrder(): readonly KnowledgeCanvasToolGroup[] {
  try {
    const savedIds: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null');
    if (Array.isArray(savedIds)) {
      const remaining = new Map(KNOWLEDGE_CANVAS_TOOL_GROUPS.map((group) => [group.id, group]));
      const ordered: KnowledgeCanvasToolGroup[] = [];
      for (const id of savedIds) {
        if (typeof id !== 'string') continue;
        const group = remaining.get(id);
        if (!group) continue;
        ordered.push(group);
        remaining.delete(id);
      }
      return [...ordered, ...remaining.values()];
    }
  } catch {
    // A malformed or unavailable local preference must not prevent the canvas from opening.
  }
  return KNOWLEDGE_CANVAS_TOOL_GROUPS;
}

export function saveKnowledgeCanvasToolOrder(groups: readonly KnowledgeCanvasToolGroup[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(groups.map(({ id }) => id)));
  } catch {
    // Keep the new order in the current canvas if local storage is unavailable.
  }
}

export function moveKnowledgeCanvasToolGroup(
  groups: readonly KnowledgeCanvasToolGroup[],
  sourceId: string,
  targetId: string,
  placement: KnowledgeCanvasToolGroupPlacement
): readonly KnowledgeCanvasToolGroup[] {
  const sourceIndex = groups.findIndex(({ id }) => id === sourceId);
  const targetIndex = groups.findIndex(({ id }) => id === targetId);
  if (sourceIndex < 0 || targetIndex < 0) return groups;

  const insertionIndex = targetIndex + (placement === 'after' ? 1 : 0);
  const nextIndex = insertionIndex > sourceIndex ? insertionIndex - 1 : insertionIndex;
  if (nextIndex === sourceIndex) return groups;

  const next = [...groups];
  const [moved] = next.splice(sourceIndex, 1);
  next.splice(nextIndex, 0, moved);
  return next;
}
