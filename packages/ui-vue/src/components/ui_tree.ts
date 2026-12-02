import type { Components } from '@guyantools/ui-core';

export type UiTreeNodeData = Components.GtTree['nodes'][number];
export interface UiTreeEventPayload {
  event: MouseEvent;
  node: UiTreeNodeData;
}
export interface UiTreeDropPayload {
  event: DragEvent;
  node: UiTreeNodeData;
  draggedNode: UiTreeNodeData;
  position: 'before' | 'inside' | 'after';
}
