export interface TaskSwitcherScrollGeometry {
  cardTop: number;
  cardBottom: number;
  viewportTop: number;
  viewportBottom: number;
  scrollTop: number;
}

export function getTaskSwitcherScrollTop({
  cardTop,
  cardBottom,
  viewportTop,
  viewportBottom,
  scrollTop,
}: TaskSwitcherScrollGeometry): number {
  if (cardTop < viewportTop) return Math.max(0, scrollTop + cardTop - viewportTop);
  if (cardBottom > viewportBottom) return Math.max(0, scrollTop + cardBottom - viewportBottom);
  return scrollTop;
}
