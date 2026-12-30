import { describe, expect, it } from 'vitest';
import {
  BENTO_MACRO_COLS,
  BENTO_MACRO_ROWS,
  BENTO_MACRO_SLOTS,
  computeVisibleWallSlots,
  findRenderKeyForItemIndex,
  resolveExpandedSlotBounds,
} from './virtualBento';

function makeItems(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `item-${index + 1}`,
    title: `Card ${index + 1}`,
  }));
}

function isRightSideKey(renderKey: string): boolean {
  const parts = renderKey.split(':');
  if (parts[0] === 'fill' || parts[0] === 'f') return parts[1] === 'right';
  return Number(parts[1]) >= 0;
}

function assertNoPairwiseOverlap(
  slots: Array<{
    renderKey: string;
    worldX: number;
    worldY: number;
    width: number;
    height: number;
  }>,
  context: string
) {
  const overlaps: string[] = [];
  for (let i = 0; i < slots.length; i++) {
    const a = slots[i];
    for (let j = i + 1; j < slots.length; j++) {
      const b = slots[j];
      const overlap =
        a.worldX < b.worldX + b.width - 1 &&
        a.worldX + a.width > b.worldX + 1 &&
        a.worldY < b.worldY + b.height - 1 &&
        a.worldY + a.height > b.worldY + 1;
      if (overlap) overlaps.push(`${context} overlap ${a.renderKey} vs ${b.renderKey}`);
    }
  }
  expect(overlaps, context).toEqual([]);
}

describe('virtualBento', () => {
  it('covers the 6x6 macro-tile completely with zero gaps and zero overlaps', () => {
    const grid = Array.from({ length: BENTO_MACRO_ROWS }, () =>
      Array.from({ length: BENTO_MACRO_COLS }, () => 0)
    );
    for (const slot of BENTO_MACRO_SLOTS) {
      for (let r = slot.row; r < slot.row + slot.rowSpan; r++) {
        for (let c = slot.col; c < slot.col + slot.colSpan; c++) {
          grid[r][c] += 1;
        }
      }
    }
    for (let r = 0; r < BENTO_MACRO_ROWS; r++) {
      for (let c = 0; c < BENTO_MACRO_COLS; c++) {
        expect(grid[r][c]).toBe(1);
      }
    }
  });

  it('keeps DOM node count bounded at extreme infinite scroll offsets', () => {
    const items = makeItems(3);
    const origin = computeVisibleWallSlots({
      items,
      viewportWidth: 1280,
      viewportHeight: 800,
      offsetX: 0,
      offsetY: 0,
      pillarWidth: 316,
      gap: 4,
      cellSize: 172,
    });
    const farAway = computeVisibleWallSlots({
      items,
      viewportWidth: 1280,
      viewportHeight: 800,
      offsetX: 500_000,
      offsetY: -300_000,
      pillarWidth: 316,
      gap: 4,
      cellSize: 172,
    });
    expect(origin.length).toBeGreaterThan(10);
    expect(origin.length).toBeLessThanOrEqual(72);
    expect(farAway.length).toBeGreaterThan(10);
    expect(farAway.length).toBeLessThanOrEqual(72);
    expect(new Set(farAway.map((entry) => entry.renderKey)).size).toBe(farAway.length);
  });

  it('maintains exact 4px spacing from the central pillar on both sides', () => {
    const slots = computeVisibleWallSlots({
      items: makeItems(4),
      viewportWidth: 1400,
      viewportHeight: 900,
      offsetX: 0,
      offsetY: 0,
      pillarWidth: 316,
      gap: 4,
      cellSize: 172,
    });
    const rightMinX = Math.min(...slots.filter((s) => s.worldX >= 0).map((s) => s.worldX));
    const leftMaxRight = Math.max(
      ...slots.filter((s) => s.worldX < 0).map((s) => s.worldX + s.width)
    );
    expect(rightMinX).toBe(316 / 2 + 4);
    expect(leftMaxRight).toBe(-(316 / 2 + 4));
  });

  it('does not repeat items in finite wall mode', () => {
    const slots = computeVisibleWallSlots({
      items: makeItems(5),
      viewportWidth: 1600,
      viewportHeight: 1200,
      offsetX: 0,
      offsetY: 0,
      finiteWall: true,
    });
    expect(slots).toHaveLength(5);
    expect(slots.every((s) => s.copyIndex === 0)).toBe(true);
  });

  it('expands every 6x6 slot on both sides to 3x3 with zero covered cards, zero gaps, and zero overlaps', () => {
    const cellSize = 172;
    const gap = 4;
    const pillarWidth = 316;
    const step = cellSize + gap;
    const rightOriginX = pillarWidth / 2 + gap;
    const leftEdgeX = -pillarWidth / 2 - gap;
    const macroH = BENTO_MACRO_ROWS * step;
    const targetSize = 3 * cellSize + 2 * gap;
    const items = makeItems(20);

    for (const cx of [-1, 0]) {
      const side = cx >= 0 ? 'right' : 'left';
      const origin = side === 'right' ? rightOriginX : leftEdgeX + gap;
      for (let slotIndex = 0; slotIndex < BENTO_MACRO_SLOTS.length; slotIndex++) {
        const renderKey = `c:${cx}:0:${slotIndex}`;
        const bounds = resolveExpandedSlotBounds({
          renderKey,
          pillarWidth,
          gap,
          cellSize,
        });
        expect(bounds, renderKey).not.toBeNull();
        expect(bounds!.width, renderKey).toBe(targetSize);
        expect(bounds!.height, renderKey).toBe(targetSize);

        const offsetX = -(bounds!.worldX + bounds!.width / 2);
        const offsetY = -(bounds!.worldY + bounds!.height / 2);
        const beforeSlots = computeVisibleWallSlots({
          items,
          viewportWidth: 2600,
          viewportHeight: 2600,
          offsetX,
          offsetY,
          pillarWidth,
          gap,
          cellSize,
        });
        const slots = computeVisibleWallSlots({
          items,
          viewportWidth: 2600,
          viewportHeight: 2600,
          offsetX,
          offsetY,
          pillarWidth,
          gap,
          cellSize,
          focusedExpansion: { renderKey },
        });

        const focused = slots.find((s) => s.renderKey === renderKey);
        expect(focused, renderKey).toBeDefined();
        expect(focused!.width, renderKey).toBe(targetSize);
        expect(focused!.height, renderKey).toBe(targetSize);
        expect(
          slots.some((s) => s.renderKey.startsWith('fill:')),
          `${renderKey} unexpected fill card`
        ).toBe(false);

        assertNoPairwiseOverlap(slots, renderKey);

        const heroCol = Math.round((bounds!.worldX - origin) / step);
        const heroRow = Math.round((bounds!.worldY + macroH / 2) / step);
        const afterByKey = new Map(slots.map((s) => [s.renderKey, s]));
        const missingCards: string[] = [];
        for (const prev of beforeSlots) {
          if (isRightSideKey(prev.renderKey) !== (side === 'right')) continue;
          const c0 = Math.round((prev.worldX - origin) / step);
          const r0 = Math.round((prev.worldY + macroH / 2) / step);
          const cSpan = Math.round((prev.width + gap) / step);
          const rSpan = Math.round((prev.height + gap) / step);
          const inCheckWindow =
            c0 < heroCol + 6 &&
            c0 + cSpan > heroCol - 3 &&
            r0 < heroRow + 6 &&
            r0 + rSpan > heroRow - 3;
          if (!inCheckWindow) continue;
          const next = afterByKey.get(prev.renderKey);
          if (!next || next.item.id !== prev.item.id) {
            missingCards.push(prev.renderKey);
          }
        }
        expect(missingCards, `${renderKey} missing cards`).toEqual([]);

        const coverage = new Map<string, number>();
        const misalignments: string[] = [];
        for (const s of slots) {
          if (isRightSideKey(s.renderKey) !== (side === 'right')) continue;
          const rawC0 = (s.worldX - origin) / step;
          const rawR0 = (s.worldY + macroH / 2) / step;
          const c0 = Math.round(rawC0);
          const r0 = Math.round(rawR0);
          const cSpan = Math.round((s.width + gap) / step);
          const rSpan = Math.round((s.height + gap) / step);
          if (Math.abs(rawC0 - c0) >= 0.001) {
            misalignments.push(`${renderKey} align c ${s.renderKey}`);
          }
          if (Math.abs(rawR0 - r0) >= 0.001) {
            misalignments.push(`${renderKey} align r ${s.renderKey}`);
          }
          for (let r = r0; r < r0 + rSpan; r++) {
            for (let c = c0; c < c0 + cSpan; c++) {
              const key = `${c},${r}`;
              coverage.set(key, (coverage.get(key) ?? 0) + 1);
            }
          }
        }
        expect(misalignments, renderKey).toEqual([]);

        const badCells: string[] = [];
        for (let r = heroRow - 4; r <= heroRow + 6; r++) {
          for (let c = heroCol - 4; c <= heroCol + 6; c++) {
            if (side === 'right' && c < 0) continue;
            if (side === 'left' && c >= 0) continue;
            const count = coverage.get(`${c},${r}`);
            if (count !== 1) badCells.push(`(${c},${r})=${count ?? 0}`);
          }
        }
        expect(badCells, renderKey).toEqual([]);
      }
    }
  });

  it('closes the pillar gap seamlessly to exact 4px with zero seam gaps when collapsePillar is true', () => {
    const cellSize = 172;
    const gap = 4;
    const pillarWidth = 316;
    const step = cellSize + gap;
    const rightOriginX = pillarWidth / 2 + gap;
    const macroH = BENTO_MACRO_ROWS * step;
    const renderKey = 'c:0:0:0';
    const slots = computeVisibleWallSlots({
      items: makeItems(20),
      viewportWidth: 2000,
      viewportHeight: 1800,
      offsetX: -200,
      offsetY: 0,
      pillarWidth,
      gap,
      cellSize,
      focusedExpansion: { renderKey, collapsePillar: true },
    });

    const rightMinX = Math.min(
      ...slots.filter((s) => isRightSideKey(s.renderKey)).map((s) => s.worldX)
    );
    const leftMaxRight = Math.max(
      ...slots.filter((s) => !isRightSideKey(s.renderKey)).map((s) => s.worldX + s.width)
    );
    expect(rightMinX - leftMaxRight).toBe(gap);

    assertNoPairwiseOverlap(slots, 'collapse');

    const unifiedCoverage = new Map<string, number>();
    for (const s of slots) {
      const rawC0 = (s.worldX - rightOriginX) / step;
      const rawR0 = (s.worldY + macroH / 2) / step;
      const c0 = Math.round(rawC0);
      const r0 = Math.round(rawR0);
      const cSpan = Math.round((s.width + gap) / step);
      const rSpan = Math.round((s.height + gap) / step);
      expect(Math.abs(rawC0 - c0), `seam align c ${s.renderKey}`).toBeLessThan(0.001);
      expect(Math.abs(rawR0 - r0), `seam align r ${s.renderKey}`).toBeLessThan(0.001);
      for (let r = r0; r < r0 + rSpan; r++) {
        for (let c = c0; c < c0 + cSpan; c++) {
          const key = `${c},${r}`;
          unifiedCoverage.set(key, (unifiedCoverage.get(key) ?? 0) + 1);
        }
      }
    }

    for (let r = -3; r <= 3; r++) {
      for (let c = -3; c <= 2; c++) {
        expect(unifiedCoverage.get(`${c},${r}`), `seam cell (${c},${r})`).toBe(1);
      }
    }
  });

  it('expands a fill remainder card cleanly without gaps or overlaps', () => {
    const cellSize = 172;
    const gap = 4;
    const pillarWidth = 316;
    const step = cellSize + gap;
    const rightOriginX = pillarWidth / 2 + gap;
    const macroH = BENTO_MACRO_ROWS * step;
    const fillKey = 'fill:right:2:2';
    const bounds = resolveExpandedSlotBounds({
      renderKey: fillKey,
      pillarWidth,
      gap,
      cellSize,
    });
    expect(bounds).not.toBeNull();

    const slots = computeVisibleWallSlots({
      items: makeItems(12),
      viewportWidth: 2200,
      viewportHeight: 2200,
      offsetX: -(bounds!.worldX + bounds!.width / 2),
      offsetY: -(bounds!.worldY + bounds!.height / 2),
      pillarWidth,
      gap,
      cellSize,
      focusedExpansion: { renderKey: fillKey },
    });

    expect(slots.find((s) => s.renderKey === fillKey)).toBeDefined();
    assertNoPairwiseOverlap(slots, fillKey);

    const coverage = new Map<string, number>();
    for (const s of slots) {
      if (!isRightSideKey(s.renderKey)) continue;
      const c0 = Math.round((s.worldX - rightOriginX) / step);
      const r0 = Math.round((s.worldY + macroH / 2) / step);
      const cSpan = Math.round((s.width + gap) / step);
      const rSpan = Math.round((s.height + gap) / step);
      for (let r = r0; r < r0 + rSpan; r++) {
        for (let c = c0; c < c0 + cSpan; c++) {
          const key = `${c},${r}`;
          coverage.set(key, (coverage.get(key) ?? 0) + 1);
        }
      }
    }
    for (let r = -1; r <= 5; r++) {
      for (let c = 0; c <= 6; c++) {
        expect(coverage.get(`${c},${r}`), `fill cell (${c},${r})`).toBe(1);
      }
    }
  });

  it('packs finite wall tightly around a 3x3 focused card with zero overlaps and zero interior holes', () => {
    const cellSize = 172;
    const gap = 4;
    const pillarWidth = 316;
    const step = cellSize + gap;
    const rightOriginX = pillarWidth / 2 + gap;
    const macroH = BENTO_MACRO_ROWS * step;
    const items = makeItems(24);
    const renderKey = 'f:right:item-13:6';

    const bounds = resolveExpandedSlotBounds({
      renderKey,
      pillarWidth,
      gap,
      cellSize,
    });
    expect(bounds).not.toBeNull();

    const slots = computeVisibleWallSlots({
      items,
      viewportWidth: 2600,
      viewportHeight: 2600,
      offsetX: 0,
      offsetY: 0,
      pillarWidth,
      gap,
      cellSize,
      finiteWall: true,
      focusedExpansion: { renderKey },
    });

    expect(slots).toHaveLength(24);
    expect(slots.every((s) => s.copyIndex === 0)).toBe(true);
    const focused = slots.find((s) => s.renderKey === renderKey);
    expect(focused).toBeDefined();
    expect(focused!.width).toBe(3 * cellSize + 2 * gap);
    expect(focused!.height).toBe(3 * cellSize + 2 * gap);
    assertNoPairwiseOverlap(slots, 'finite');

    const rightCoverage = new Map<string, number>();
    let maxRow = 0;
    for (const s of slots) {
      if (!isRightSideKey(s.renderKey)) continue;
      const c0 = Math.round((s.worldX - rightOriginX) / step);
      const r0 = Math.round((s.worldY + macroH / 2) / step);
      const cSpan = Math.round((s.width + gap) / step);
      const rSpan = Math.round((s.height + gap) / step);
      maxRow = Math.max(maxRow, r0 + rSpan - 1);
      for (let r = r0; r < r0 + rSpan; r++) {
        for (let c = c0; c < c0 + cSpan; c++) {
          const key = `${c},${r}`;
          rightCoverage.set(key, (rightCoverage.get(key) ?? 0) + 1);
        }
      }
    }

    for (let r = 0; r < maxRow; r++) {
      for (let c = 0; c < BENTO_MACRO_COLS; c++) {
        expect(rightCoverage.get(`${c},${r}`), `finite cell (${c},${r})`).toBe(1);
      }
    }
  });

  it('preserves relative order of surviving keys during expand and shrink in infinite and finite modes', () => {
    const assertOrderPreserved = (before: string[], expanded: string[], label: string) => {
      const beforeIdx = new Map(before.map((key, index) => [key, index]));
      let lastIndex = -1;
      for (const key of expanded) {
        const idx = beforeIdx.get(key);
        if (idx === undefined) continue;
        expect(idx, `${label} key ${key}`).toBeGreaterThan(lastIndex);
        lastIndex = idx;
      }
    };

    const items = makeItems(24);
    const infiniteKey = 'c:0:0:0';
    const infBefore = computeVisibleWallSlots({
      items,
      viewportWidth: 2000,
      viewportHeight: 1600,
      offsetX: 0,
      offsetY: 0,
      pillarWidth: 316,
      gap: 4,
      cellSize: 172,
    }).map((s) => s.renderKey);
    const infExpanded = computeVisibleWallSlots({
      items,
      viewportWidth: 2000,
      viewportHeight: 1600,
      offsetX: 0,
      offsetY: 0,
      pillarWidth: 316,
      gap: 4,
      cellSize: 172,
      focusedExpansion: { renderKey: infiniteKey },
    }).map((s) => s.renderKey);
    expect(infExpanded).toContain(infiniteKey);
    assertOrderPreserved(infBefore, infExpanded, 'infinite expand');
    assertOrderPreserved(infExpanded, infBefore, 'infinite shrink');

    const finiteKey = 'f:right:item-13:6';
    const finBefore = computeVisibleWallSlots({
      items,
      viewportWidth: 2600,
      viewportHeight: 2600,
      offsetX: 0,
      offsetY: 0,
      pillarWidth: 316,
      gap: 4,
      cellSize: 172,
      finiteWall: true,
    }).map((s) => s.renderKey);
    const finExpanded = computeVisibleWallSlots({
      items,
      viewportWidth: 2600,
      viewportHeight: 2600,
      offsetX: 0,
      offsetY: 0,
      pillarWidth: 316,
      gap: 4,
      cellSize: 172,
      finiteWall: true,
      focusedExpansion: { renderKey: finiteKey },
    }).map((s) => s.renderKey);
    expect(finExpanded).toEqual(finBefore);
  });

  it('preserves canonical renderKey and item for all covered, partially-covered, and corner-clipped neighbors', () => {
    const cellSize = 172;
    const gap = 4;
    const pillarWidth = 316;
    const step = cellSize + gap;
    const rightOriginX = pillarWidth / 2 + gap;
    const macroH = BENTO_MACRO_ROWS * step;
    const items = makeItems(24);

    const assertOutsideHero = (
      entry: { worldX: number; worldY: number; width: number; height: number; renderKey: string },
      heroC0: number,
      heroR0: number
    ) => {
      const c0 = Math.round((entry.worldX - rightOriginX) / step);
      const r0 = Math.round((entry.worldY + macroH / 2) / step);
      const c1 = c0 + Math.round((entry.width + gap) / step);
      const r1 = r0 + Math.round((entry.height + gap) / step);
      const overlapsHero = c0 < heroC0 + 3 && c1 > heroC0 && r0 < heroR0 + 3 && r1 > heroR0;
      expect(overlapsHero, `${entry.renderKey} overlaps hero`).toBe(false);
    };

    const before0 = computeVisibleWallSlots({
      items,
      viewportWidth: 2600,
      viewportHeight: 2600,
      offsetX: 0,
      offsetY: 0,
      pillarWidth,
      gap,
      cellSize,
    });
    const after0 = computeVisibleWallSlots({
      items,
      viewportWidth: 2600,
      viewportHeight: 2600,
      offsetX: 0,
      offsetY: 0,
      pillarWidth,
      gap,
      cellSize,
      focusedExpansion: { renderKey: 'c:0:0:0' },
    });

    const beforeMap0 = new Map(before0.map((s) => [s.renderKey, s]));
    const afterMap0 = new Map(after0.map((s) => [s.renderKey, s]));

    // Both completely covered cards (c:0:0:1, c:0:-1:18) and partially clipped cards (c:0:0:4, c:0:-1:14) stay alive outside hero.
    for (const key of ['c:0:0:1', 'c:0:-1:18', 'c:0:0:4', 'c:0:-1:14']) {
      const preserved = afterMap0.get(key);
      expect(preserved, key).toBeDefined();
      expect(preserved!.item.id, key).toBe(beforeMap0.get(key)!.item.id);
      assertOutsideHero(preserved!, 0, -1);
    }
    expect(after0.some((s) => s.renderKey.startsWith('fill:'))).toBe(false);

    // Expanding c:0:0:15 (1x1 at 1,4 -> 3x3 cols 1..3 rows 3..5) corner-clips 2x2 slot c:0:0:9 and covers inner cards.
    const after15 = computeVisibleWallSlots({
      items,
      viewportWidth: 2600,
      viewportHeight: 2600,
      offsetX: 0,
      offsetY: 0,
      pillarWidth,
      gap,
      cellSize,
      focusedExpansion: { renderKey: 'c:0:0:15' },
    });
    const afterMap15 = new Map(after15.map((s) => [s.renderKey, s]));
    for (const key of ['c:0:0:9', 'c:0:0:12', 'c:0:0:16', 'c:0:0:18', 'c:0:0:19']) {
      const preserved = afterMap15.get(key);
      expect(preserved, key).toBeDefined();
      expect(preserved!.item.id, key).toBe(beforeMap0.get(key)!.item.id);
      assertOutsideHero(preserved!, 1, 3);
    }
    expect(after15.some((s) => s.renderKey.startsWith('fill:'))).toBe(false);
  });

  it('finds renderKeys for finite, core infinite, and far-off infinite item indices', () => {
    expect(
      findRenderKeyForItemIndex({ itemIndex: 0, itemId: 'item-1', itemCount: 10, finiteWall: true })
    ).toBe('f:right:item-1:0');
    expect(
      findRenderKeyForItemIndex({ itemIndex: 1, itemId: 'item-2', itemCount: 10, finiteWall: true })
    ).toBe('f:left:item-2:0');
    expect(
      findRenderKeyForItemIndex({ itemIndex: 7, itemId: 'item-8', itemCount: 10, finiteWall: true })
    ).toBe('f:left:item-8:3');

    const many = makeItems(500);
    for (const idx of [0, 1, 20, 41, 180]) {
      const renderKey = findRenderKeyForItemIndex({
        itemIndex: idx,
        itemId: many[idx].id,
        itemCount: many.length,
        finiteWall: false,
      });
      expect(renderKey, `index ${idx}`).not.toBeNull();
      const bounds = resolveExpandedSlotBounds({
        renderKey: renderKey!,
        pillarWidth: 316,
        gap: 4,
        cellSize: 172,
      });
      expect(bounds, `bounds ${idx}`).not.toBeNull();
      const slots = computeVisibleWallSlots({
        items: many,
        viewportWidth: 1600,
        viewportHeight: 1000,
        offsetX: -(bounds!.worldX + bounds!.width / 2),
        offsetY: -(bounds!.worldY + bounds!.height / 2),
        pillarWidth: 316,
        gap: 4,
        cellSize: 172,
        focusedExpansion: { renderKey: renderKey! },
      });
      const hit = slots.find((s) => s.renderKey === renderKey);
      expect(hit, `hit ${idx}`).toBeDefined();
      expect(hit!.item.id, `item ${idx}`).toBe(many[idx].id);
    }

    expect(
      findRenderKeyForItemIndex({ itemIndex: 5, itemId: 'x', itemCount: 5, finiteWall: false })
    ).toBeNull();
  });

  it('returns consistent overlap-free repacked slots across changing pan offsets', () => {
    const items = makeItems(20);
    const renderKey = 'c:0:0:0';
    const offsets = [
      { offsetX: 0, offsetY: 0 },
      { offsetX: -120, offsetY: 80 },
      { offsetX: -240, offsetY: 160 },
    ];
    let baselineHero: { worldX: number; worldY: number; width: number; height: number } | undefined;
    for (const { offsetX, offsetY } of offsets) {
      const slots = computeVisibleWallSlots({
        items,
        viewportWidth: 1800,
        viewportHeight: 1400,
        offsetX,
        offsetY,
        pillarWidth: 316,
        gap: 4,
        cellSize: 172,
        focusedExpansion: { renderKey },
      });
      const hero = slots.find((s) => s.renderKey === renderKey);
      expect(hero).toBeDefined();
      const geom = {
        worldX: hero!.worldX,
        worldY: hero!.worldY,
        width: hero!.width,
        height: hero!.height,
      };
      if (!baselineHero) baselineHero = geom;
      else expect(geom).toEqual(baselineHero);
      assertNoPairwiseOverlap(slots, `pan ${offsetX},${offsetY}`);
    }
  });
});
