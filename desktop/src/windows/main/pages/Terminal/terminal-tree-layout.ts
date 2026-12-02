export type TreeLayoutOrientation = 'horizontal' | 'vertical';

export interface TreeLayoutRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TreeLayoutHandle {
  orientation: TreeLayoutOrientation;
  splitKey: string;
  bounds: TreeLayoutRect;
  splitPosition: number;
}

export interface TreeLayoutModel<T> {
  items: Array<{ item: T; rect: TreeLayoutRect }>;
  handles: TreeLayoutHandle[];
}

export function buildBalancedTreeLayout<T>(
  items: T[],
  getRatio: (splitKey: string) => number | undefined,
  getItemKey: (item: T) => string
): TreeLayoutModel<T> {
  const rects: Array<TreeLayoutRect | undefined> = Array.from({ length: items.length });
  const handles: TreeLayoutHandle[] = [];

  function visit(
    start: number,
    end: number,
    bounds: TreeLayoutRect,
    orientation: TreeLayoutOrientation
  ) {
    const count = end - start;
    if (count <= 0) return;
    if (count === 1) {
      rects[start] = bounds;
      return;
    }

    const splitKey = JSON.stringify(items.slice(start, end).map(getItemKey));
    const ratio = clamp(getRatio(splitKey) ?? 0.5, 0.18, 0.82);
    const firstCount = Math.ceil(count / 2);
    const split = orientation === 'vertical' ? bounds.width * ratio : bounds.height * ratio;
    handles.push({
      orientation,
      splitKey,
      bounds,
      splitPosition: orientation === 'vertical' ? bounds.left + split : bounds.top + split,
    });
    const firstBounds =
      orientation === 'vertical' ? { ...bounds, width: split } : { ...bounds, height: split };
    const secondBounds =
      orientation === 'vertical'
        ? {
            ...bounds,
            left: bounds.left + split,
            width: bounds.width - split,
          }
        : {
            ...bounds,
            top: bounds.top + split,
            height: bounds.height - split,
          };
    const nextOrientation: TreeLayoutOrientation =
      orientation === 'vertical' ? 'horizontal' : 'vertical';

    visit(start, start + firstCount, firstBounds, nextOrientation);
    visit(start + firstCount, end, secondBounds, nextOrientation);
  }

  const rootOrientation: TreeLayoutOrientation = items.length > 1 ? 'vertical' : 'horizontal';
  visit(0, items.length, { left: 0, top: 0, width: 100, height: 100 }, rootOrientation);

  return {
    items: items.map((item, index) => ({
      item,
      rect: rects[index] ?? { left: 0, top: 0, width: 100, height: 100 },
    })),
    handles,
  };
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
