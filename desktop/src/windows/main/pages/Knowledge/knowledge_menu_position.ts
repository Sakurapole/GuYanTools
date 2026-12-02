export interface KnowledgeMenuAnchorRect {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface KnowledgeMenuViewport {
  width: number;
  height: number;
}

export interface KnowledgeMenuSize {
  width: number;
  height: number;
}

export function getKnowledgeMenuPosition(
  anchor: KnowledgeMenuAnchorRect,
  viewport: KnowledgeMenuViewport,
  menu: KnowledgeMenuSize,
  gap = 6,
  margin = 10
) {
  const maxX = Math.max(margin, viewport.width - menu.width - margin);
  const x = Math.min(Math.max(anchor.right - menu.width, margin), maxX);
  const spaceBelow = viewport.height - anchor.bottom;
  const spaceAbove = anchor.top;
  const opensAbove = spaceBelow < menu.height + gap && spaceAbove > spaceBelow;
  const preferredY = opensAbove ? anchor.top - menu.height - gap : anchor.bottom + gap;
  const maxY = Math.max(margin, viewport.height - menu.height - margin);

  return {
    x,
    y: Math.min(Math.max(preferredY, margin), maxY),
  };
}
