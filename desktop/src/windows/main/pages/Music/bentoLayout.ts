/** Irregular Bento card proportions supported by the 2D music wall. */
export type BentoSpan = '1x1' | '2x1' | '1x2' | '2x2';

export interface WallPlacement<T> {
  renderKey: string;
  item: T;
  span: BentoSpan;
  originalIndex: number;
  copyIndex: number;
}

export const BENTO_SPAN_AREA: Record<BentoSpan, number> = {
  '1x1': 1,
  '2x1': 2,
  '1x2': 2,
  '2x2': 4,
};

const LEFT_WALL_SPANS: readonly BentoSpan[] = [
  '2x2',
  '1x1',
  '1x2',
  '1x1',
  '2x1',
  '1x1',
  '1x1',
  '1x2',
  '2x1',
  '1x1',
  '2x2',
  '1x1',
  '1x1',
  '2x1',
];

const RIGHT_WALL_SPANS: readonly BentoSpan[] = [
  '1x2',
  '2x1',
  '1x1',
  '1x1',
  '2x2',
  '1x1',
  '1x1',
  '2x1',
  '1x2',
  '1x1',
  '1x1',
  '2x2',
  '2x1',
  '1x1',
];

/**
 * Splits a list of items across left and right walls around the central pillar.
 * When `repeatWhenSparse` is enabled and items do not fill `targetCellsPerSide`,
 * cards are cyclically repeated with unique render keys so the spatial canvas
 * remains richly populated without empty voids.
 */
export function buildBentoWalls<T extends { id: string }>(
  items: readonly T[],
  options: {
    targetCellsPerSide?: number;
    repeatWhenSparse?: boolean;
    uniformSquare?: boolean;
  } = {}
): { left: WallPlacement<T>[]; right: WallPlacement<T>[] } {
  if (!items.length) return { left: [], right: [] };

  const targetCells = Math.max(4, options.targetCellsPerSide ?? 28);
  const repeat = options.repeatWhenSparse ?? true;
  const uniform = options.uniformSquare ?? false;

  const left: WallPlacement<T>[] = [];
  const right: WallPlacement<T>[] = [];
  const copyCounts = new Map<string, number>();

  const nextPlacement = (
    item: T,
    originalIndex: number,
    side: 'left' | 'right',
    slotIndex: number
  ): WallPlacement<T> => {
    const copyIndex = copyCounts.get(item.id) ?? 0;
    copyCounts.set(item.id, copyIndex + 1);
    const pattern = side === 'left' ? LEFT_WALL_SPANS : RIGHT_WALL_SPANS;
    const span: BentoSpan = uniform ? '1x1' : pattern[slotIndex % pattern.length];
    return {
      renderKey: `${side}:${item.id}#${copyIndex}`,
      item,
      span,
      originalIndex,
      copyIndex,
    };
  };

  let leftArea = 0;
  let rightArea = 0;

  // First pass: distribute every unique item evenly across both sides.
  for (let index = 0; index < items.length; index++) {
    const side: 'left' | 'right' = rightArea <= leftArea ? 'right' : 'left';
    const targetList = side === 'left' ? left : right;
    const placement = nextPlacement(items[index], index, side, targetList.length);
    targetList.push(placement);
    if (side === 'left') leftArea += BENTO_SPAN_AREA[placement.span];
    else rightArea += BENTO_SPAN_AREA[placement.span];
  }

  if (!repeat) return { left, right };

  // Second pass: repeat items cyclically to satisfy the cell density budget on both walls.
  let cursor = 0;
  const maxPerSide = Math.max(targetCells, 48);
  while (leftArea < targetCells && left.length < maxPerSide) {
    const originalIndex = cursor % items.length;
    const placement = nextPlacement(items[originalIndex], originalIndex, 'left', left.length);
    left.push(placement);
    leftArea += BENTO_SPAN_AREA[placement.span];
    cursor++;
  }

  while (rightArea < targetCells && right.length < maxPerSide) {
    const originalIndex = cursor % items.length;
    const placement = nextPlacement(items[originalIndex], originalIndex, 'right', right.length);
    right.push(placement);
    rightArea += BENTO_SPAN_AREA[placement.span];
    cursor++;
  }

  return { left, right };
}
