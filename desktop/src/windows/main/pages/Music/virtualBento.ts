/** Irregular Bento card proportions supported by the virtualized 2D music wall. */
export type BentoSpan = '1x1' | '2x1' | '1x2' | '2x2';

export interface MacroSlotTemplate {
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
  span: BentoSpan;
}

export interface VirtualWallPlacement<T> {
  renderKey: string;
  worldX: number;
  worldY: number;
  width: number;
  height: number;
  span: BentoSpan;
  item: T;
  copyIndex: number;
  isPrimary: boolean;
}

export interface FocusedSlotExpansion {
  renderKey: string;
  collapsePillar?: boolean;
}

export interface ExpandedSlotBounds {
  renderKey: string;
  side: 'left' | 'right';
  worldX: number;
  worldY: number;
  width: number;
  height: number;
}

/**
 * Gap-free 6x6 irregular Bento macro-tile template (21 cards covering all 36 cells).
 */
export const BENTO_MACRO_COLS = 6;
export const BENTO_MACRO_ROWS = 6;

export const BENTO_MACRO_SLOTS: readonly MacroSlotTemplate[] = [
  // Row 0-1
  { col: 0, row: 0, colSpan: 2, rowSpan: 2, span: '2x2' },
  { col: 2, row: 0, colSpan: 1, rowSpan: 1, span: '1x1' },
  { col: 3, row: 0, colSpan: 2, rowSpan: 1, span: '2x1' },
  { col: 5, row: 0, colSpan: 1, rowSpan: 2, span: '1x2' },
  { col: 2, row: 1, colSpan: 1, rowSpan: 2, span: '1x2' },
  { col: 3, row: 1, colSpan: 1, rowSpan: 1, span: '1x1' },
  { col: 4, row: 1, colSpan: 1, rowSpan: 1, span: '1x1' },
  // Row 2-3
  { col: 0, row: 2, colSpan: 1, rowSpan: 1, span: '1x1' },
  { col: 1, row: 2, colSpan: 1, rowSpan: 1, span: '1x1' },
  { col: 3, row: 2, colSpan: 2, rowSpan: 2, span: '2x2' },
  { col: 5, row: 2, colSpan: 1, rowSpan: 1, span: '1x1' },
  { col: 0, row: 3, colSpan: 2, rowSpan: 1, span: '2x1' },
  { col: 2, row: 3, colSpan: 1, rowSpan: 2, span: '1x2' },
  { col: 5, row: 3, colSpan: 1, rowSpan: 1, span: '1x1' },
  // Row 4-5
  { col: 0, row: 4, colSpan: 1, rowSpan: 2, span: '1x2' },
  { col: 1, row: 4, colSpan: 1, rowSpan: 1, span: '1x1' },
  { col: 3, row: 4, colSpan: 2, rowSpan: 1, span: '2x1' },
  { col: 5, row: 4, colSpan: 1, rowSpan: 2, span: '1x2' },
  { col: 1, row: 5, colSpan: 2, rowSpan: 1, span: '2x1' },
  { col: 3, row: 5, colSpan: 1, rowSpan: 1, span: '1x1' },
  { col: 4, row: 5, colSpan: 1, rowSpan: 1, span: '1x1' },
];

export const SQUARE_MACRO_COLS = 4;
export const SQUARE_MACRO_ROWS = 4;

export const SQUARE_MACRO_SLOTS: readonly MacroSlotTemplate[] = Array.from(
  { length: SQUARE_MACRO_COLS * SQUARE_MACRO_ROWS },
  (_, index) => ({
    col: index % SQUARE_MACRO_COLS,
    row: Math.floor(index / SQUARE_MACRO_COLS),
    colSpan: 1,
    rowSpan: 1,
    span: '1x1' as const,
  })
);

function pickDeterministicIndex(
  cx: number,
  cy: number,
  slotIndex: number,
  slotCount: number,
  itemCount: number
): { itemIndex: number; copyIndex: number; isPrimary: boolean } {
  const isCoreMacro = cy === 0 && (cx === 0 || cx === -1);
  if (isCoreMacro) {
    const sideOffset = cx === 0 ? 0 : 1;
    const raw = sideOffset + slotIndex * 2;
    return {
      itemIndex: raw % itemCount,
      copyIndex: Math.floor(raw / itemCount),
      isPrimary: raw < itemCount,
    };
  }
  const chunkHash = Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663);
  const offset = Math.abs(chunkHash) % itemCount;
  const stride = itemCount > 4 ? 3 : 1;
  const raw = offset + slotIndex * stride + Math.abs(cx + cy * 3) * slotCount;
  return {
    itemIndex: raw % itemCount,
    copyIndex: Math.floor(raw / itemCount) + 1,
    isPrimary: false,
  };
}

interface ParsedRenderSlot {
  renderKey: string;
  side: 'left' | 'right';
  worldX: number;
  worldY: number;
  width: number;
  height: number;
  gridCol: number;
  gridRow: number;
  colSpan: number;
  rowSpan: number;
  cx?: number;
  cy?: number;
  slotIndex: number;
  finite: boolean;
  isFill?: boolean;
}

type LayoutMetrics = ReturnType<typeof getLayoutMetrics>;

function getLayoutMetrics(params: {
  pillarWidth?: number;
  gap?: number;
  cellSize?: number;
  uniformSquare?: boolean;
}) {
  const pillarWidth = params.pillarWidth ?? 316;
  const gap = params.gap ?? 4;
  const cellSize = params.cellSize ?? 172;
  const uniform = params.uniformSquare === true;
  const macroCols = uniform ? SQUARE_MACRO_COLS : BENTO_MACRO_COLS;
  const macroRows = uniform ? SQUARE_MACRO_ROWS : BENTO_MACRO_ROWS;
  const template = uniform ? SQUARE_MACRO_SLOTS : BENTO_MACRO_SLOTS;
  const step = cellSize + gap;
  const macroW = macroCols * step;
  const macroH = macroRows * step;
  const halfPillar = pillarWidth / 2;
  const rightOriginX = halfPillar + gap;
  const leftEdgeX = -halfPillar - gap;
  return {
    pillarWidth,
    gap,
    cellSize,
    uniform,
    macroCols,
    macroRows,
    template,
    step,
    macroW,
    macroH,
    halfPillar,
    rightOriginX,
    leftEdgeX,
  };
}

function gridColToWorldX(gridCol: number, metrics: LayoutMetrics): number {
  return gridCol >= 0
    ? metrics.rightOriginX + gridCol * metrics.step
    : metrics.leftEdgeX + gridCol * metrics.step + metrics.gap;
}

function gridRowToWorldY(gridRow: number, metrics: LayoutMetrics): number {
  return -metrics.macroH / 2 + gridRow * metrics.step;
}

function spanToSize(spanCells: number, metrics: LayoutMetrics): number {
  return spanCells * metrics.cellSize + (spanCells - 1) * metrics.gap;
}

function isSameSideCol(a: number, b: number): boolean {
  return a >= 0 === b >= 0;
}

function parseRenderKeySlot(renderKey: string, metrics: LayoutMetrics): ParsedRenderSlot | null {
  const parts = renderKey.split(':');
  const { template, macroCols, macroRows } = metrics;

  if (parts[0] === 'c' && parts.length === 4) {
    const cx = Number(parts[1]);
    const cy = Number(parts[2]);
    const slotIndex = Number(parts[3]);
    if (!Number.isInteger(cx) || !Number.isInteger(cy) || !Number.isInteger(slotIndex)) return null;
    const slot = template[slotIndex];
    if (!slot) return null;
    const gridCol = cx * macroCols + slot.col;
    const gridRow = cy * macroRows + slot.row;
    return {
      renderKey,
      side: cx >= 0 ? 'right' : 'left',
      worldX: gridColToWorldX(gridCol, metrics),
      worldY: gridRowToWorldY(gridRow, metrics),
      width: spanToSize(slot.colSpan, metrics),
      height: spanToSize(slot.rowSpan, metrics),
      gridCol,
      gridRow,
      colSpan: slot.colSpan,
      rowSpan: slot.rowSpan,
      cx,
      cy,
      slotIndex,
      finite: false,
    };
  }

  if (parts[0] === 'fill' && parts.length === 4) {
    const side = parts[1];
    const gridCol = Number(parts[2]);
    const gridRow = Number(parts[3]);
    if (
      (side !== 'left' && side !== 'right') ||
      !Number.isInteger(gridCol) ||
      !Number.isInteger(gridRow)
    ) {
      return null;
    }
    if ((side === 'right' && gridCol < 0) || (side === 'left' && gridCol >= 0)) return null;
    return {
      renderKey,
      side,
      worldX: gridColToWorldX(gridCol, metrics),
      worldY: gridRowToWorldY(gridRow, metrics),
      width: spanToSize(1, metrics),
      height: spanToSize(1, metrics),
      gridCol,
      gridRow,
      colSpan: 1,
      rowSpan: 1,
      cx: Math.floor(gridCol / macroCols),
      cy: Math.floor(gridRow / macroRows),
      slotIndex: 0,
      finite: false,
      isFill: true,
    };
  }

  if (parts[0] === 'f' && parts.length >= 4) {
    const side = parts[1];
    const slotIndex = Number(parts[parts.length - 1]);
    if ((side !== 'left' && side !== 'right') || !Number.isInteger(slotIndex) || slotIndex < 0) {
      return null;
    }
    const macroIdx = Math.floor(slotIndex / template.length);
    const localIdx = slotIndex % template.length;
    const slot = template[localIdx];
    const gridCol = side === 'right' ? slot.col : -(slot.col + slot.colSpan);
    const gridRow = macroIdx * macroRows + slot.row;
    return {
      renderKey,
      side,
      worldX: gridColToWorldX(gridCol, metrics),
      worldY: gridRowToWorldY(gridRow, metrics),
      width: spanToSize(slot.colSpan, metrics),
      height: spanToSize(slot.rowSpan, metrics),
      gridCol,
      gridRow,
      colSpan: slot.colSpan,
      rowSpan: slot.rowSpan,
      slotIndex,
      finite: true,
    };
  }

  return null;
}

function computeExpansionGeometry(parsed: ParsedRenderSlot, metrics: LayoutMetrics) {
  const fCol = parsed.gridCol;
  const fRow = parsed.gridRow;
  let heroCol: number;
  let heroRow: number;

  if (parsed.finite) {
    heroCol =
      parsed.side === 'right'
        ? Math.max(0, Math.min(metrics.macroCols - 3, fCol))
        : Math.max(-metrics.macroCols, Math.min(-3, fCol + parsed.colSpan - 3));
    heroRow = Math.max(0, fRow - Math.ceil((3 - parsed.rowSpan) / 2));
  } else {
    heroCol = parsed.side === 'right' ? Math.max(0, fCol) : Math.min(-3, fCol + parsed.colSpan - 3);
    heroRow = fRow - Math.ceil((3 - parsed.rowSpan) / 2);
  }

  const size = spanToSize(3, metrics);
  return {
    side: parsed.side,
    heroCol,
    heroRow,
    worldX: gridColToWorldX(heroCol, metrics),
    worldY: gridRowToWorldY(heroRow, metrics),
    width: size,
    height: size,
  };
}

export function resolveExpandedSlotBounds(params: {
  renderKey: string;
  pillarWidth?: number;
  gap?: number;
  cellSize?: number;
  uniformSquare?: boolean;
}): ExpandedSlotBounds | null {
  const metrics = getLayoutMetrics(params);
  const parsed = parseRenderKeySlot(params.renderKey, metrics);
  if (!parsed) return null;
  const geom = computeExpansionGeometry(parsed, metrics);
  return {
    renderKey: params.renderKey,
    side: geom.side,
    worldX: geom.worldX,
    worldY: geom.worldY,
    width: geom.width,
    height: geom.height,
  };
}

export function findRenderKeyForItemIndex(params: {
  itemIndex: number;
  itemId: string;
  itemCount: number;
  finiteWall?: boolean;
  uniformSquare?: boolean;
  maxRingRadius?: number;
}): string | null {
  const { itemIndex, itemId, itemCount } = params;
  if (itemCount <= 0 || itemIndex < 0 || itemIndex >= itemCount) return null;

  if (params.finiteWall) {
    const side = itemIndex % 2 === 0 ? 'right' : 'left';
    const slotIndex = Math.floor(itemIndex / 2);
    return `f:${side}:${itemId}:${slotIndex}`;
  }

  const template = params.uniformSquare ? SQUARE_MACRO_SLOTS : BENTO_MACRO_SLOTS;
  if (itemIndex < template.length * 2) {
    const cx = itemIndex % 2 === 0 ? 0 : -1;
    const slotIndex = Math.floor(itemIndex / 2);
    return `c:${cx}:0:${slotIndex}`;
  }

  const maxRadius = params.maxRingRadius ?? 18;
  for (let radius = 1; radius <= maxRadius; radius++) {
    for (let cy = -radius; cy <= radius; cy++) {
      for (let cx = -1 - radius; cx <= radius; cx++) {
        const ring = Math.max(Math.abs(cy), cx >= 0 ? cx : Math.abs(cx + 1));
        if (ring !== radius) continue;
        for (let slotIndex = 0; slotIndex < template.length; slotIndex++) {
          if (
            pickDeterministicIndex(cx, cy, slotIndex, template.length, itemCount).itemIndex ===
            itemIndex
          ) {
            return `c:${cx}:${cy}:${slotIndex}`;
          }
        }
      }
    }
  }

  return null;
}

function spanCandidatesFor(
  colSpan: number,
  rowSpan: number
): Array<{ w: number; h: number; span: BentoSpan }> {
  if (colSpan === 2 && rowSpan === 2) {
    return [
      { w: 2, h: 2, span: '2x2' },
      { w: 2, h: 1, span: '2x1' },
      { w: 1, h: 2, span: '1x2' },
      { w: 1, h: 1, span: '1x1' },
    ];
  }
  if (colSpan === 2 && rowSpan === 1) {
    return [
      { w: 2, h: 1, span: '2x1' },
      { w: 1, h: 1, span: '1x1' },
    ];
  }
  if (colSpan === 1 && rowSpan === 2) {
    return [
      { w: 1, h: 2, span: '1x2' },
      { w: 1, h: 1, span: '1x1' },
    ];
  }
  return [{ w: 1, h: 1, span: '1x1' }];
}

function packRemainderCells<T extends { id: string }>(
  cells: Array<{ col: number; row: number }>,
  side: 'left' | 'right',
  metrics: LayoutMetrics,
  displacedItems: Array<{ item: T; copyIndex: number; isPrimary: boolean }>,
  items: readonly T[]
): VirtualWallPlacement<T>[] {
  const free = new Set(cells.map((cell) => `${cell.col},${cell.row}`));
  const sorted = [...cells].sort((a, b) => a.row - b.row || a.col - b.col);
  const placements: VirtualWallPlacement<T>[] = [];
  let reuseIdx = 0;

  for (const cell of sorted) {
    const key = `${cell.col},${cell.row}`;
    if (!free.has(key)) continue;
    free.delete(key);

    let colSpan = 1;
    let rowSpan = 1;
    let span: BentoSpan = '1x1';
    const rightKey = `${cell.col + 1},${cell.row}`;
    const downKey = `${cell.col},${cell.row + 1}`;

    if (isSameSideCol(cell.col, cell.col + 1) && free.has(rightKey)) {
      free.delete(rightKey);
      colSpan = 2;
      span = '2x1';
    } else if (free.has(downKey)) {
      free.delete(downKey);
      rowSpan = 2;
      span = '1x2';
    }

    let picked: { item: T; copyIndex: number; isPrimary: boolean };
    if (reuseIdx < displacedItems.length) {
      picked = displacedItems[reuseIdx++];
    } else {
      const hash = Math.abs(Math.imul(cell.col, 73856093) ^ Math.imul(cell.row, 19349663));
      picked = {
        item: items[hash % items.length],
        copyIndex: 1,
        isPrimary: false,
      };
    }

    placements.push({
      renderKey: `fill:${side}:${cell.col}:${cell.row}`,
      worldX: gridColToWorldX(cell.col, metrics),
      worldY: gridRowToWorldY(cell.row, metrics),
      width: spanToSize(colSpan, metrics),
      height: spanToSize(rowSpan, metrics),
      span,
      item: picked.item,
      copyIndex: picked.copyIndex,
      isPrimary: picked.isPrimary,
    });
  }

  return placements;
}

function packFiniteFocusedSide<T extends { id: string }>(
  sideItems: readonly T[],
  side: 'left' | 'right',
  focusedSlotIndex: number,
  heroCol: number,
  heroRow: number,
  metrics: LayoutMetrics
): VirtualWallPlacement<T>[] {
  const { macroCols, template } = metrics;
  const occupied = new Set<string>();
  const markOccupied = (col: number, row: number, colSpan: number, rowSpan: number) => {
    for (let r = row; r < row + rowSpan; r++) {
      for (let c = col; c < col + colSpan; c++) {
        occupied.add(`${c},${r}`);
      }
    }
  };
  const isBoxFree = (col: number, row: number, colSpan: number, rowSpan: number) => {
    for (let r = row; r < row + rowSpan; r++) {
      for (let c = col; c < col + colSpan; c++) {
        if (occupied.has(`${c},${r}`)) return false;
      }
    }
    return true;
  };

  markOccupied(heroCol, heroRow, 3, 3);
  const ordered: Array<VirtualWallPlacement<T> | undefined> = Array.from({
    length: sideItems.length,
  });
  const focusedItem = sideItems[focusedSlotIndex];
  if (focusedItem) {
    ordered[focusedSlotIndex] = {
      renderKey: `f:${side}:${focusedItem.id}:${focusedSlotIndex}`,
      worldX: gridColToWorldX(heroCol, metrics),
      worldY: gridRowToWorldY(heroRow, metrics),
      width: spanToSize(3, metrics),
      height: spanToSize(3, metrics),
      span: '2x2',
      item: focusedItem,
      copyIndex: 0,
      isPrimary: true,
    };
  }

  const colOrder =
    side === 'right'
      ? Array.from({ length: macroCols }, (_, idx) => idx)
      : Array.from({ length: macroCols }, (_, idx) => -1 - idx);

  let scanRow = 0;
  for (let slotIndex = 0; slotIndex < sideItems.length; slotIndex++) {
    if (slotIndex === focusedSlotIndex) continue;
    const item = sideItems[slotIndex];
    const preferred = template[slotIndex % template.length];
    const candidates = spanCandidatesFor(preferred.colSpan, preferred.rowSpan);

    let placed = false;
    while (!placed) {
      for (const anchorCol of colOrder) {
        if (occupied.has(`${anchorCol},${scanRow}`)) continue;
        for (const cand of candidates) {
          const leftCol = side === 'right' ? anchorCol : anchorCol - cand.w + 1;
          const rightCol = leftCol + cand.w - 1;
          const inBounds =
            side === 'right'
              ? leftCol >= 0 && rightCol < macroCols
              : leftCol >= -macroCols && rightCol <= -1;
          if (!inBounds) continue;
          if (!isBoxFree(leftCol, scanRow, cand.w, cand.h)) continue;
          markOccupied(leftCol, scanRow, cand.w, cand.h);
          ordered[slotIndex] = {
            renderKey: `f:${side}:${item.id}:${slotIndex}`,
            worldX: gridColToWorldX(leftCol, metrics),
            worldY: gridRowToWorldY(scanRow, metrics),
            width: spanToSize(cand.w, metrics),
            height: spanToSize(cand.h, metrics),
            span: cand.span,
            item,
            copyIndex: 0,
            isPrimary: true,
          };
          placed = true;
          break;
        }
        if (placed) break;
      }
      if (!placed) scanRow += 1;
    }
  }

  return ordered.filter((entry): entry is VirtualWallPlacement<T> => Boolean(entry));
}

interface BentoRect {
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
}

interface WindowCard<T> extends BentoRect {
  key: string;
  intersectsHero: boolean;
  picked: { item: T; copyIndex: number; isPrimary: boolean };
}

function solveMinCostAssignment(costMatrix: readonly (readonly number[])[]): number[] {
  const n = costMatrix.length;
  if (n === 0) return [];
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  const minv = new Float64Array(n + 1);
  const used = new Uint8Array(n + 1);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    minv.fill(Infinity);
    used.fill(0);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      const rowCosts = costMatrix[i0 - 1];
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = rowCosts[j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const result = Array.from({ length: n }, () => 0);
  for (let j = 1; j <= n; j++) {
    if (p[j] > 0) result[p[j] - 1] = j - 1;
  }
  return result;
}

function rectToSpan(colSpan: number, rowSpan: number): BentoSpan {
  if (colSpan === 2 && rowSpan === 2) return '2x2';
  if (colSpan === 2) return '2x1';
  if (rowSpan === 2) return '1x2';
  return '1x1';
}

interface RepackResult<T> {
  heroPlacement: VirtualWallPlacement<T>;
  removedKeys: Set<string>;
  remappedSlots: Map<string, VirtualWallPlacement<T>>;
}

interface RepackCacheEntry {
  itemsRef: readonly unknown[];
  renderKey: string;
  pillarWidth: number;
  gap: number;
  cellSize: number;
  uniform: boolean;
  result: RepackResult<unknown> | null;
}

let lastRepackCache: RepackCacheEntry | null = null;

function repackWindowAroundHero<T extends { id: string }>(
  focusedParsed: ParsedRenderSlot,
  focusedGeom: ReturnType<typeof computeExpansionGeometry>,
  metrics: LayoutMetrics,
  items: readonly T[]
): RepackResult<T> | null {
  const { macroCols, macroRows, template } = metrics;
  const { side, heroCol, heroRow } = focusedGeom;
  const heroC1 = heroCol + 3;
  const heroR1 = heroRow + 3;
  const heroCenterCol = heroCol + 1.5;
  const heroCenterRow = heroRow + 1.5;

  const isInHero = (col: number, row: number) =>
    col >= heroCol && col < heroC1 && row >= heroRow && row < heroR1;

  for (const pad of [2, 3, 4]) {
    const wC0 = side === 'right' ? Math.max(0, heroCol - pad) : heroCol - pad;
    const wC1 = side === 'right' ? heroCol + 3 + pad : Math.min(0, heroCol + 3 + pad);
    const wR0 = heroRow - pad;
    const wR1 = heroRow + 3 + pad;

    const minCx = Math.floor(wC0 / macroCols);
    const maxCx = Math.floor((wC1 - 1) / macroCols);
    const minCy = Math.floor(wR0 / macroRows);
    const maxCy = Math.floor((wR1 - 1) / macroRows);

    const windowCards: WindowCard<T>[] = [];
    const freeCells = new Set<string>();
    const cellCoords: Array<{ col: number; row: number }> = [];
    const removedKeys = new Set<string>();
    let heroPlacement: VirtualWallPlacement<T> | null = null;

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let slotIndex = 0; slotIndex < template.length; slotIndex++) {
          const slot = template[slotIndex];
          const sCol = cx * macroCols + slot.col;
          const sRow = cy * macroRows + slot.row;
          const sC1 = sCol + slot.colSpan;
          const sR1 = sRow + slot.rowSpan;
          if (!(sCol < wC1 && sC1 > wC0 && sRow < wR1 && sR1 > wR0)) continue;

          const key = `c:${cx}:${cy}:${slotIndex}`;
          removedKeys.add(key);
          const picked = pickDeterministicIndex(cx, cy, slotIndex, template.length, items.length);
          const pickedRecord = {
            item: items[picked.itemIndex],
            copyIndex: picked.copyIndex,
            isPrimary: picked.isPrimary,
          };

          if (key === focusedParsed.renderKey) {
            heroPlacement = {
              renderKey: focusedParsed.renderKey,
              worldX: focusedGeom.worldX,
              worldY: focusedGeom.worldY,
              width: focusedGeom.width,
              height: focusedGeom.height,
              span: '2x2',
              ...pickedRecord,
            };
          } else {
            const intersectsHero = sCol < heroC1 && sC1 > heroCol && sRow < heroR1 && sR1 > heroRow;
            windowCards.push({
              key,
              col: sCol,
              row: sRow,
              colSpan: slot.colSpan,
              rowSpan: slot.rowSpan,
              intersectsHero,
              picked: pickedRecord,
            });
          }

          for (let r = sRow; r < sR1; r++) {
            for (let c = sCol; c < sC1; c++) {
              if (isInHero(c, r)) continue;
              const cellKey = `${c},${r}`;
              if (!freeCells.has(cellKey)) {
                freeCells.add(cellKey);
                cellCoords.push({ col: c, row: r });
              }
            }
          }
        }
      }
    }

    const totalFree = cellCoords.length;
    const totalCards = windowCards.length;
    if (totalFree < totalCards) continue;

    const rects = new Set<BentoRect>();
    const cellOwner = new Map<string, BentoRect>();
    for (const cell of cellCoords) {
      const rect: BentoRect = { col: cell.col, row: cell.row, colSpan: 1, rowSpan: 1 };
      rects.add(rect);
      cellOwner.set(`${cell.col},${cell.row}`, rect);
    }

    const mergeRects = (
      members: BentoRect[],
      col: number,
      row: number,
      colSpan: number,
      rowSpan: number
    ) => {
      for (const m of members) rects.delete(m);
      const merged: BentoRect = { col, row, colSpan, rowSpan };
      rects.add(merged);
      for (let r = row; r < row + rowSpan; r++) {
        for (let c = col; c < col + colSpan; c++) {
          cellOwner.set(`${c},${r}`, merged);
        }
      }
    };

    const getSingleCell = (col: number, row: number): BentoRect | null => {
      const owner = cellOwner.get(`${col},${row}`);
      return owner && owner.colSpan === 1 && owner.rowSpan === 1 ? owner : null;
    };

    let mergesNeeded = totalFree - totalCards;

    // Pass A: keep intact outer multi-cell cards farthest from the hero first to minimize ripple.
    const outerMulti = windowCards
      .filter((card) => !card.intersectsHero && card.colSpan * card.rowSpan > 1)
      .sort((a, b) => {
        const da = Math.hypot(
          a.col + a.colSpan / 2 - heroCenterCol,
          a.row + a.rowSpan / 2 - heroCenterRow
        );
        const db = Math.hypot(
          b.col + b.colSpan / 2 - heroCenterCol,
          b.row + b.rowSpan / 2 - heroCenterRow
        );
        return db - da || a.row - b.row || a.col - b.col;
      });

    for (const card of outerMulti) {
      if (mergesNeeded <= 0) break;
      const cost = card.colSpan * card.rowSpan - 1;
      if (cost <= mergesNeeded) {
        const members: BentoRect[] = [];
        for (let r = card.row; r < card.row + card.rowSpan; r++) {
          for (let c = card.col; c < card.col + card.colSpan; c++) {
            const owner = getSingleCell(c, r);
            if (owner) members.push(owner);
          }
        }
        if (members.length === card.colSpan * card.rowSpan) {
          mergeRects(members, card.col, card.row, card.colSpan, card.rowSpan);
          mergesNeeded -= cost;
        }
      } else if (card.colSpan === 2 && card.rowSpan === 2 && mergesNeeded >= 1) {
        const halves: Array<{ col: number; row: number; colSpan: number; rowSpan: number }> = [
          { col: card.col, row: card.row, colSpan: 2, rowSpan: 1 },
          { col: card.col, row: card.row + 1, colSpan: 2, rowSpan: 1 },
          { col: card.col, row: card.row, colSpan: 1, rowSpan: 2 },
          { col: card.col + 1, row: card.row, colSpan: 1, rowSpan: 2 },
        ].sort((a, b) => {
          const da = Math.hypot(
            a.col + a.colSpan / 2 - heroCenterCol,
            a.row + a.rowSpan / 2 - heroCenterRow
          );
          const db = Math.hypot(
            b.col + b.colSpan / 2 - heroCenterCol,
            b.row + b.rowSpan / 2 - heroCenterRow
          );
          return db - da;
        });
        for (const half of halves) {
          const a = getSingleCell(half.col, half.row);
          const b =
            half.colSpan === 2
              ? getSingleCell(half.col + 1, half.row)
              : getSingleCell(half.col, half.row + 1);
          if (a && b) {
            mergeRects([a, b], half.col, half.row, half.colSpan, half.rowSpan);
            mergesNeeded -= 1;
            break;
          }
        }
      }
    }

    // Pass B1: preserve intact 2-cell strips of clipped 2x2 cards.
    if (mergesNeeded > 0) {
      for (const card of windowCards) {
        if (mergesNeeded <= 0) break;
        if (!card.intersectsHero || card.colSpan !== 2 || card.rowSpan !== 2) continue;
        const candidates: Array<{ col: number; row: number; colSpan: number; rowSpan: number }> = [
          { col: card.col, row: card.row, colSpan: 2, rowSpan: 1 },
          { col: card.col, row: card.row + 1, colSpan: 2, rowSpan: 1 },
          { col: card.col, row: card.row, colSpan: 1, rowSpan: 2 },
          { col: card.col + 1, row: card.row, colSpan: 1, rowSpan: 2 },
        ];
        for (const cand of candidates) {
          const a = getSingleCell(cand.col, cand.row);
          const b =
            cand.colSpan === 2
              ? getSingleCell(cand.col + 1, cand.row)
              : getSingleCell(cand.col, cand.row + 1);
          if (a && b) {
            mergeRects([a, b], cand.col, cand.row, cand.colSpan, cand.rowSpan);
            mergesNeeded -= 1;
            break;
          }
        }
      }
    }

    // Pass B2: merge adjacent 1x1 pairs farthest from the hero into 2x1 or 1x2.
    while (mergesNeeded > 0) {
      const singles = [...rects]
        .filter((rect) => rect.colSpan === 1 && rect.rowSpan === 1)
        .sort((a, b) => {
          const da = Math.hypot(a.col + 0.5 - heroCenterCol, a.row + 0.5 - heroCenterRow);
          const db = Math.hypot(b.col + 0.5 - heroCenterCol, b.row + 0.5 - heroCenterRow);
          return db - da || a.row - b.row || a.col - b.col;
        });
      let merged = false;
      for (const a of singles) {
        const right = isSameSideCol(a.col, a.col + 1) ? getSingleCell(a.col + 1, a.row) : null;
        if (right) {
          mergeRects([a, right], a.col, a.row, 2, 1);
          mergesNeeded -= 1;
          merged = true;
          break;
        }
        const down = getSingleCell(a.col, a.row + 1);
        if (down) {
          mergeRects([a, down], a.col, a.row, 1, 2);
          mergesNeeded -= 1;
          merged = true;
          break;
        }
      }
      if (!merged) break;
    }

    // Pass B3: merge aligned 2x1+2x1 or 1x2+1x2 pairs into 2x2 if more merges are still needed.
    while (mergesNeeded > 0) {
      const twos = [...rects]
        .filter((rect) => rect.colSpan * rect.rowSpan === 2)
        .sort((a, b) => {
          const da = Math.hypot(
            a.col + a.colSpan / 2 - heroCenterCol,
            a.row + a.rowSpan / 2 - heroCenterRow
          );
          const db = Math.hypot(
            b.col + b.colSpan / 2 - heroCenterCol,
            b.row + b.rowSpan / 2 - heroCenterRow
          );
          return db - da || a.row - b.row || a.col - b.col;
        });
      let merged = false;
      for (const a of twos) {
        if (a.colSpan === 2 && a.rowSpan === 1) {
          const below = cellOwner.get(`${a.col},${a.row + 1}`);
          if (
            below &&
            below !== a &&
            below.col === a.col &&
            below.row === a.row + 1 &&
            below.colSpan === 2 &&
            below.rowSpan === 1
          ) {
            mergeRects([a, below], a.col, a.row, 2, 2);
            mergesNeeded -= 1;
            merged = true;
            break;
          }
        } else if (a.colSpan === 1 && a.rowSpan === 2) {
          const right = isSameSideCol(a.col, a.col + 1)
            ? cellOwner.get(`${a.col + 1},${a.row}`)
            : undefined;
          if (
            right &&
            right !== a &&
            right.col === a.col + 1 &&
            right.row === a.row &&
            right.colSpan === 1 &&
            right.rowSpan === 2
          ) {
            mergeRects([a, right], a.col, a.row, 2, 2);
            mergesNeeded -= 1;
            merged = true;
            break;
          }
        }
      }
      if (!merged) break;
    }

    if (mergesNeeded !== 0) continue;

    // Stage 3: lock untouched cards onto their original boxes, then run exact Hungarian matching on the remainder.
    const rectByBox = new Map<string, BentoRect>();
    for (const rect of rects) {
      rectByBox.set(`${rect.col},${rect.row},${rect.colSpan},${rect.rowSpan}`, rect);
    }

    const remappedSlots = new Map<string, VirtualWallPlacement<T>>();
    const usedRects = new Set<BentoRect>();
    const remCards: WindowCard<T>[] = [];

    for (const card of windowCards) {
      const exact = rectByBox.get(`${card.col},${card.row},${card.colSpan},${card.rowSpan}`);
      if (exact && !usedRects.has(exact)) {
        usedRects.add(exact);
        remappedSlots.set(card.key, {
          renderKey: card.key,
          worldX: gridColToWorldX(exact.col, metrics),
          worldY: gridRowToWorldY(exact.row, metrics),
          width: spanToSize(exact.colSpan, metrics),
          height: spanToSize(exact.rowSpan, metrics),
          span: rectToSpan(exact.colSpan, exact.rowSpan),
          ...card.picked,
        });
      } else {
        remCards.push(card);
      }
    }

    const remRects = [...rects].filter((rect) => !usedRects.has(rect));
    if (remCards.length > 0) {
      const costMatrix = remCards.map((c) => {
        const cMidCol = c.col + c.colSpan / 2;
        const cMidRow = c.row + c.rowSpan / 2;
        return remRects.map((t) => {
          const dc = cMidCol - (t.col + t.colSpan / 2);
          const dr = cMidRow - (t.row + t.rowSpan / 2);
          let cost = dc * dc + dr * dr;
          const contained =
            t.col >= c.col &&
            t.col + t.colSpan <= c.col + c.colSpan &&
            t.row >= c.row &&
            t.row + t.rowSpan <= c.row + c.rowSpan;
          if (contained) cost -= 0.5;
          if (t.colSpan !== c.colSpan || t.rowSpan !== c.rowSpan) cost += 0.25;
          return cost;
        });
      });

      const assignment = solveMinCostAssignment(costMatrix);
      for (let i = 0; i < remCards.length; i++) {
        const card = remCards[i];
        const target = remRects[assignment[i]];
        remappedSlots.set(card.key, {
          renderKey: card.key,
          worldX: gridColToWorldX(target.col, metrics),
          worldY: gridRowToWorldY(target.row, metrics),
          width: spanToSize(target.colSpan, metrics),
          height: spanToSize(target.rowSpan, metrics),
          span: rectToSpan(target.colSpan, target.rowSpan),
          ...card.picked,
        });
      }
    }

    if (!heroPlacement) {
      const heroCx = focusedParsed.cx ?? Math.floor(heroCol / macroCols);
      const heroCy = focusedParsed.cy ?? Math.floor(heroRow / macroRows);
      const picked = pickDeterministicIndex(
        heroCx,
        heroCy,
        focusedParsed.slotIndex,
        template.length,
        items.length
      );
      heroPlacement = {
        renderKey: focusedParsed.renderKey,
        worldX: focusedGeom.worldX,
        worldY: focusedGeom.worldY,
        width: focusedGeom.width,
        height: focusedGeom.height,
        span: '2x2',
        item: items[picked.itemIndex],
        copyIndex: picked.copyIndex,
        isPrimary: picked.isPrimary,
      };
    }

    return { heroPlacement, removedKeys, remappedSlots };
  }

  return null;
}

export interface ComputeVirtualWallParams<T> {
  items: readonly T[];
  viewportWidth: number;
  viewportHeight: number;
  offsetX: number;
  offsetY: number;
  pillarWidth?: number;
  gap?: number;
  cellSize?: number;
  overscan?: number;
  uniformSquare?: boolean;
  finiteWall?: boolean;
  focusedExpansion?: FocusedSlotExpansion | null;
}

/**
 * Computes only the visible cards intersecting the current viewport (plus overscan)
 * around a central pillar occupying [-pillarWidth/2, +pillarWidth/2] in world space.
 * Supports true infinite scrolling in all 4 directions with bounded DOM count,
 * in-place 3x3 card expansion with overlap-free neighbor reflow, and pillar collapse.
 */
export function computeVisibleWallSlots<T extends { id: string }>(
  params: ComputeVirtualWallParams<T>
): VirtualWallPlacement<T>[] {
  const { items } = params;
  if (!items.length) return [];

  const viewportWidth = Math.max(320, params.viewportWidth);
  const viewportHeight = Math.max(240, params.viewportHeight);
  const metrics = getLayoutMetrics(params);
  const {
    pillarWidth,
    gap,
    cellSize,
    macroCols,
    macroRows,
    template,
    macroW,
    macroH,
    rightOriginX,
    leftEdgeX,
  } = metrics;
  const finite = params.finiteWall === true;

  const focusedParsed = params.focusedExpansion
    ? parseRenderKeySlot(params.focusedExpansion.renderKey, metrics)
    : null;
  const focusedGeom = focusedParsed ? computeExpansionGeometry(focusedParsed, metrics) : null;
  const collapsePillar = Boolean(focusedGeom && params.focusedExpansion?.collapsePillar === true);
  const oppositeShift = focusedGeom
    ? focusedGeom.side === 'right'
      ? pillarWidth + gap
      : -(pillarWidth + gap)
    : 0;
  const baseOverscan = params.overscan ?? cellSize * 0.9;
  const extraHorizontalOverscan = collapsePillar ? pillarWidth + gap : 0;
  const extraVerticalOverscan = 0;

  const viewLeft = -viewportWidth / 2 - params.offsetX - baseOverscan - extraHorizontalOverscan;
  const viewRight = viewportWidth / 2 - params.offsetX + baseOverscan + extraHorizontalOverscan;
  const viewTop = -viewportHeight / 2 - params.offsetY - baseOverscan - extraVerticalOverscan;
  const viewBottom = viewportHeight / 2 - params.offsetY + baseOverscan + extraVerticalOverscan;

  const isVisible = (entry: { worldX: number; worldY: number; width: number; height: number }) =>
    !(
      entry.worldX + entry.width < viewLeft ||
      entry.worldX > viewRight ||
      entry.worldY + entry.height < viewTop ||
      entry.worldY > viewBottom
    );

  const results: VirtualWallPlacement<T>[] = [];

  if (finite) {
    const leftItems: T[] = [];
    const rightItems: T[] = [];
    items.forEach((item, index) => {
      if (index % 2 === 0) rightItems.push(item);
      else leftItems.push(item);
    });

    const emitFiniteSide = (sideItems: T[], side: 'left' | 'right') => {
      if (!sideItems.length) return;
      if (focusedGeom && focusedParsed?.finite && focusedGeom.side === side) {
        const packed = packFiniteFocusedSide(
          sideItems,
          side,
          focusedParsed.slotIndex,
          focusedGeom.heroCol,
          focusedGeom.heroRow,
          metrics
        );
        for (const entry of packed) {
          if (entry.renderKey === focusedParsed.renderKey || isVisible(entry)) {
            results.push(entry);
          }
        }
        return;
      }

      for (let slotIndex = 0; slotIndex < sideItems.length; slotIndex++) {
        const macroIdx = Math.floor(slotIndex / template.length);
        const localIdx = slotIndex % template.length;
        const slot = template[localIdx];
        const gridCol = side === 'right' ? slot.col : -(slot.col + slot.colSpan);
        const gridRow = macroIdx * macroRows + slot.row;
        let worldX = gridColToWorldX(gridCol, metrics);
        if (collapsePillar && focusedGeom && focusedGeom.side !== side) {
          worldX += oppositeShift;
        }
        const entry: VirtualWallPlacement<T> = {
          renderKey: `f:${side}:${sideItems[slotIndex].id}:${slotIndex}`,
          worldX,
          worldY: gridRowToWorldY(gridRow, metrics),
          width: spanToSize(slot.colSpan, metrics),
          height: spanToSize(slot.rowSpan, metrics),
          span: slot.span,
          item: sideItems[slotIndex],
          copyIndex: 0,
          isPrimary: true,
        };
        if (isVisible(entry)) {
          results.push(entry);
        }
      }
    };

    emitFiniteSide(rightItems, 'right');
    emitFiniteSide(leftItems, 'left');
    return results;
  }

  // Canonical gap-free 3x3 expansion on infinite wall: locally repack with area conservation so zero cards disappear.
  const removedKeys = new Set<string>();
  const remappedSlots = new Map<string, VirtualWallPlacement<T>>();
  const remainderPlacements: VirtualWallPlacement<T>[] = [];
  let heroPlacement: VirtualWallPlacement<T> | null = null;

  if (focusedGeom && focusedParsed && !focusedParsed.finite) {
    let repacked: RepackResult<T> | null;
    if (
      lastRepackCache &&
      lastRepackCache.itemsRef === items &&
      lastRepackCache.renderKey === focusedParsed.renderKey &&
      lastRepackCache.pillarWidth === metrics.pillarWidth &&
      lastRepackCache.gap === metrics.gap &&
      lastRepackCache.cellSize === metrics.cellSize &&
      lastRepackCache.uniform === metrics.uniform
    ) {
      repacked = lastRepackCache.result as RepackResult<T> | null;
    } else {
      repacked = repackWindowAroundHero(focusedParsed, focusedGeom, metrics, items);
      lastRepackCache = {
        itemsRef: items,
        renderKey: focusedParsed.renderKey,
        pillarWidth: metrics.pillarWidth,
        gap: metrics.gap,
        cellSize: metrics.cellSize,
        uniform: metrics.uniform,
        result: repacked as RepackResult<unknown> | null,
      };
    }
    if (repacked) {
      heroPlacement = repacked.heroPlacement;
      for (const key of repacked.removedKeys) removedKeys.add(key);
      for (const [key, entry] of repacked.remappedSlots) remappedSlots.set(key, entry);
    } else {
      const { side, heroCol, heroRow } = focusedGeom;
      const heroC1 = heroCol + 3;
      const heroR1 = heroRow + 3;
      const heroMinCx = Math.floor(heroCol / macroCols);
      const heroMaxCx = Math.floor((heroCol + 2) / macroCols);
      const heroMinCy = Math.floor(heroRow / macroRows);
      const heroMaxCy = Math.floor((heroRow + 2) / macroRows);

      const fallbackCells: Array<{ col: number; row: number }> = [];
      for (let cy = heroMinCy; cy <= heroMaxCy; cy++) {
        for (let cx = heroMinCx; cx <= heroMaxCx; cx++) {
          for (let slotIndex = 0; slotIndex < template.length; slotIndex++) {
            const slot = template[slotIndex];
            const sCol = cx * macroCols + slot.col;
            const sRow = cy * macroRows + slot.row;
            const sC1 = sCol + slot.colSpan;
            const sR1 = sRow + slot.rowSpan;
            if (!(sCol < heroC1 && sC1 > heroCol && sRow < heroR1 && sR1 > heroRow)) continue;

            const key = `c:${cx}:${cy}:${slotIndex}`;
            removedKeys.add(key);
            const picked = pickDeterministicIndex(cx, cy, slotIndex, template.length, items.length);
            const pickedRecord = {
              item: items[picked.itemIndex],
              copyIndex: picked.copyIndex,
              isPrimary: picked.isPrimary,
            };

            if (key === focusedParsed.renderKey) {
              heroPlacement = {
                renderKey: focusedParsed.renderKey,
                worldX: focusedGeom.worldX,
                worldY: focusedGeom.worldY,
                width: focusedGeom.width,
                height: focusedGeom.height,
                span: '2x2',
                ...pickedRecord,
              };
              continue;
            }

            for (let r = sRow; r < sR1; r++) {
              for (let c = sCol; c < sC1; c++) {
                if (c >= heroCol && c < heroC1 && r >= heroRow && r < heroR1) continue;
                fallbackCells.push({ col: c, row: r });
              }
            }
          }
        }
      }

      if (!heroPlacement) {
        const heroCx = focusedParsed.cx ?? Math.floor(heroCol / macroCols);
        const heroCy = focusedParsed.cy ?? Math.floor(heroRow / macroRows);
        const picked = pickDeterministicIndex(
          heroCx,
          heroCy,
          focusedParsed.slotIndex,
          template.length,
          items.length
        );
        heroPlacement = {
          renderKey: focusedParsed.renderKey,
          worldX: focusedGeom.worldX,
          worldY: focusedGeom.worldY,
          width: focusedGeom.width,
          height: focusedGeom.height,
          span: '2x2',
          item: items[picked.itemIndex],
          copyIndex: picked.copyIndex,
          isPrimary: picked.isPrimary,
        };
      }

      if (fallbackCells.length) {
        remainderPlacements.push(...packRemainderCells(fallbackCells, side, metrics, [], items));
      }
    }
  }

  const minCy = Math.floor((viewTop + macroH / 2) / macroH);
  const maxCy = Math.floor((viewBottom + macroH / 2) / macroH);

  // Right infinite half-plane starts at +halfPillar + gap.
  const minRightCx = Math.max(0, Math.floor((viewLeft - rightOriginX) / macroW));
  const maxRightCx = Math.floor((viewRight - rightOriginX) / macroW);

  // Left infinite half-plane ends at -halfPillar - gap (indexed by negative cx: -1, -2, ...).
  const minLeftCx = Math.floor((viewLeft - leftEdgeX) / macroW);
  const maxLeftCx = Math.min(-1, Math.floor((viewRight - leftEdgeX) / macroW));

  let heroEmitted = false;
  const emittedRemapped = new Set<string>();
  const appendMacro = (cx: number, cy: number) => {
    const side: 'left' | 'right' = cx >= 0 ? 'right' : 'left';
    const shiftX = collapsePillar && focusedGeom && side !== focusedGeom.side ? oppositeShift : 0;
    for (let slotIndex = 0; slotIndex < template.length; slotIndex++) {
      const renderKey = `c:${cx}:${cy}:${slotIndex}`;
      if (heroPlacement && renderKey === heroPlacement.renderKey) {
        results.push(heroPlacement);
        heroEmitted = true;
        continue;
      }
      const remapped = remappedSlots.get(renderKey);
      if (remapped) {
        emittedRemapped.add(renderKey);
        if (isVisible(remapped)) {
          results.push(remapped);
        }
        continue;
      }
      if (removedKeys.has(renderKey)) continue;
      const slot = template[slotIndex];
      const gridCol = cx * macroCols + slot.col;
      const gridRow = cy * macroRows + slot.row;
      const entry: VirtualWallPlacement<T> = {
        renderKey,
        worldX: gridColToWorldX(gridCol, metrics) + shiftX,
        worldY: gridRowToWorldY(gridRow, metrics),
        width: spanToSize(slot.colSpan, metrics),
        height: spanToSize(slot.rowSpan, metrics),
        span: slot.span,
        item: items[0],
        copyIndex: 0,
        isPrimary: false,
      };
      if (!isVisible(entry)) continue;
      const { itemIndex, copyIndex, isPrimary } = pickDeterministicIndex(
        cx,
        cy,
        slotIndex,
        template.length,
        items.length
      );
      entry.item = items[itemIndex];
      entry.copyIndex = copyIndex;
      entry.isPrimary = isPrimary;
      results.push(entry);
    }
  };

  for (let cy = minCy; cy <= maxCy; cy++) {
    for (let cx = minRightCx; cx <= maxRightCx; cx++) {
      appendMacro(cx, cy);
    }
    for (let cx = minLeftCx; cx <= maxLeftCx; cx++) {
      appendMacro(cx, cy);
    }
  }

  for (const [key, remapped] of remappedSlots) {
    if (!emittedRemapped.has(key) && isVisible(remapped)) {
      results.push(remapped);
    }
  }
  for (const filler of remainderPlacements) {
    if (isVisible(filler)) {
      results.push(filler);
    }
  }
  if (heroPlacement && !heroEmitted) {
    results.push(heroPlacement);
  }

  return results;
}
