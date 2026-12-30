import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS_CARD_ORDER as order } from '@/contracts/app_config';
import {
  editCardPlacement,
  layoutSettingsCards,
  moveSettingsCard,
  reorderCardPlacements,
  settingsCardRects,
  settingsCategories,
  SETTINGS_CARD_GAP,
} from './settingsCardLayout';

describe('settings card projection', () => {
  it('keeps custom anchors across reflow while automatic cards adapt to the window', () => {
    const custom = {
      general: { position: { x: -2700, y: 3600 }, size: { width: 411, height: 276 } },
    };
    for (const width of [412, 1200, 1900]) {
      const slots = settingsCardRects(width, 740, order.length);
      const layout = layoutSettingsCards(slots, order, custom);
      expect(layout[0]).toEqual({ x: -2700, y: 3600, width: 411, height: 276 });
      expect(layout.slice(1)).toEqual(slots.slice(1));
    }
  });

  it('keeps a gutter, even when resizing one of several intersecting manual rectangles', () => {
    const slots = settingsCardRects(1280, 740, order.length);
    const position = { x: -82, y: -45 };
    const before = { general: { position }, shortcuts: { position: { x: 14, y: 34 } } };
    const size = { width: 1000, height: 1700 };
    const next = editCardPlacement(slots, order, before, 'shortcuts', { size });
    expect(before.general.position).toEqual(position);
    expect(next.general?.position).not.toEqual(position);
    const layout = layoutSettingsCards(slots, order, next);
    expect(layout[2]).toEqual({ ...before.shortcuts.position, ...size });
    for (const [i, a] of layout.entries()) {
      for (const b of layout.slice(0, i)) {
        expect(
          a.x + a.width + SETTINGS_CARD_GAP <= b.x ||
            a.y + a.height + SETTINGS_CARD_GAP <= b.y ||
            b.x + b.width + SETTINGS_CARD_GAP <= a.x ||
            b.y + b.height + SETTINGS_CARD_GAP <= a.y
        ).toBe(true);
      }
    }
  });

  it('keeps per-card sizes during sorting and allows separately resetting each override', () => {
    const slots = settingsCardRects(1100, 720, order.length);
    const position = { x: 1930, y: -120 };
    const size = { width: 260, height: 212 };
    const custom = { general: { position, size } };
    const moved = moveSettingsCard(order, 0, 1)!;
    const sorted = reorderCardPlacements(order, moved, custom);
    expect(sorted['file-transfer']?.position).toEqual(position);
    expect(sorted.general?.size).toEqual(size);
    expect(editCardPlacement(slots, order, custom, 'general', { size: undefined })).toEqual({
      general: { position },
    });
    expect(editCardPlacement(slots, order, custom, 'general', { position: undefined })).toEqual({
      general: { size },
    });
  });

  it('does not persist temporary reflow of other custom cards when moving a distant card', () => {
    const slots = settingsCardRects(460, 740, order.length);
    const original = {
      general: { size: { width: 560, height: 385 } },
      'file-transfer': { size: { width: 410, height: 130 } },
    };
    const patch = { position: { x: -2805, y: 318 } };
    const changed = editCardPlacement(slots, order, original, 'shortcuts', patch);
    expect(changed).toEqual({ ...original, shortcuts: patch });
  });

  it('maps each settings tab to one unique card and fills the three asymmetric columns', () => {
    expect(new Set(order)).toEqual(new Set(Object.keys(settingsCategories)));
    const [a, b, c, d, e, f, g] = settingsCardRects(1200, 760, order.length);
    expect(a.x).toBe(d.x);
    expect(d.x).toBe(f.x);
    expect(b.x).toBe(e.x);
    expect(b.width).toBeGreaterThan(a.width);
    expect(a.width).toBeGreaterThan(c.width);
    expect(a.y).toBe(b.y);
    expect(b.y).toBe(c.y);
    expect(d.y).toBe(e.y);
    expect(d.height).toBeGreaterThan(f.height);
    expect(b.x - a.x - a.width).toBe(6);
    expect(d.y - a.y - a.height).toBe(6);
    expect(g.y - c.y - c.height).toBe(6);
    expect(f.y + f.height).toBe(c.y + c.height);
    expect(e.y + e.height).toBe(c.y + c.height);
    expect(g.y).toBeGreaterThan(c.y + c.height);
  });

  it('keeps every slot inside the width without collisions on reflow or changes in font size', () => {
    for (const font of [12, 16, 20, 24]) {
      for (const width of [320, 575, 576, 600, 919, 920, 1280, 1600, 3200]) {
        const rects = settingsCardRects(width, 550, order.length, font);
        expect(rects).toHaveLength(order.length);
        for (const [i, rect] of rects.entries()) {
          expect(rect.x).toBeGreaterThanOrEqual(0);
          expect(rect.x + rect.width).toBeLessThanOrEqual(width);
          expect(rect.height).toBeGreaterThan(0);
          for (const other of rects.slice(0, i)) {
            expect(
              rect.x >= other.x + other.width ||
                rect.x + rect.width <= other.x ||
                rect.y >= other.y + other.height ||
                rect.y + rect.height <= other.y
            ).toBe(true);
          }
        }
      }
    }
  });

  it('inserts in both directions without rewriting the original or accepting invalid drops', () => {
    const moved = moveSettingsCard(order, 0, 3);
    expect(moved?.slice(0, 4)).toEqual(['file-transfer', 'shortcuts', 'plugins', 'general']);
    expect(moveSettingsCard(moved!, 3, 0)).toEqual(order);
    expect(moveSettingsCard(order, 0, -1)).toBeUndefined();
    expect(moveSettingsCard(order, 2, 2)).toBeUndefined();
    expect(moveSettingsCard(order, 1, order.length)).toBeUndefined();
  });
});
