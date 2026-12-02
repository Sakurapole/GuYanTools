export interface GtTreeNodeData {
  id: string;
  label: string;
  tooltip?: string;
  meta?: string;
  badge?: string;
  iconText?: string;
  selectable?: boolean;
  disabled?: boolean;
  children?: GtTreeNodeData[];
  kind?: string;
  data?: unknown;
  [key: string]: unknown;
}

export interface GtTreeNodeDetail {
  node: GtTreeNodeData;
}
export interface GtTreeEventDetail extends GtTreeNodeDetail {
  event: MouseEvent;
}
export interface GtTreeNodeDropDetail extends GtTreeNodeDetail {
  event: DragEvent;
  position: 'before' | 'inside' | 'after';
}
export interface GtTreeDropDetail extends GtTreeNodeDropDetail {
  draggedNode: GtTreeNodeData;
}

export const treeNodeParts = [
  'node',
  'row',
  'toggle',
  'toggle-icon',
  'icon',
  'content',
  'label',
  'meta',
  'badge',
  'children',
  'children-inner',
];

export function exportedTreeParts(nodes: GtTreeNodeData[]): string {
  const parts = new Set(treeNodeParts);
  const visit = (node: GtTreeNodeData): void => {
    if (node.kind && /^[a-zA-Z0-9_-]+$/.test(node.kind)) {
      parts.add(`node-${node.kind}`);
      parts.add(`nested-node-${node.kind}`);
      parts.add(`row-${node.kind}`);
    }
    node.children?.forEach(visit);
  };
  nodes.forEach(visit);
  return [...parts].join(',');
}
