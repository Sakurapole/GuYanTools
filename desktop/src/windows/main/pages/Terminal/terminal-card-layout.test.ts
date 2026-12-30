import { describe, expect, it } from 'vitest';
import {
  CARD_EDGES,
  CARD_GAP,
  adjustTerminalCard,
  commitTerminalCardEdit,
  layoutTerminalCards,
  terminalCardSlots,
  type CardRects,
} from './terminal-card-layout';

function checkSpacing(rects: CardRects) {
  const entries = [...rects.values()];
  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    expect(a.width).toBeGreaterThan(0);
    expect(a.height).toBeGreaterThan(0);
    for (const b of entries.slice(i + 1)) {
      if (
        a.x + a.width + CARD_GAP > b.x &&
        b.x + b.width + CARD_GAP > a.x &&
        a.y + a.height + CARD_GAP > b.y &&
        b.y + b.height + CARD_GAP > a.y
      )
        throw new Error(`Overlapping tiles: ${JSON.stringify([a, b])}`);
    }
  }
}

const launchers = Array.from({ length: 12 }, (_, i) => `profile:local:${i}`);
const sessions = ['local:one', 'ssh:two', 'ssh:three', 'local:four', 'ssh:five'];

describe('terminal card layout', () => {
  it('does not discard SSH anchors while only local profiles have loaded', () => {
    const slots = terminalCardSlots(900, [], launchers);
    const saved = { 'profile:ssh:later': { position: { x: 346, y: 200 } } };
    expect(commitTerminalCardEdit(slots, saved, launchers[0])).toMatchObject(saved);
  });

  it('packs different numbers of live terminals and launchers across window and font sizes', () => {
    for (const width of [320, 510, 690, 900, 1199, 1640]) {
      for (const count of [0, 1, 2, 3, 5]) {
        const rects = terminalCardSlots(
          width,
          sessions.slice(0, count),
          launchers,
          count === 2 ? 22 : 16
        );
        expect(rects.size).toBe(launchers.length + count);
        checkSpacing(rects);
        for (const rect of rects.values()) {
          expect(rect.x).toBeGreaterThanOrEqual(0);
          expect(rect.x + rect.width).toBeLessThanOrEqual(width);
        }
      }
    }
  });

  it('anchors the opposite edge, including at minimum and maximum sizes', () => {
    const rect = { x: 160, y: 75, width: 520, height: 340 };
    for (const edge of CARD_EDGES) {
      const changed = adjustTerminalCard(rect, edge, 36, 44, true);
      expect(changed.x).toBe(edge.includes('w') ? 196 : 160);
      expect(changed.y).toBe(edge.includes('n') ? 119 : 75);
      expect(changed.x + changed.width).toBe(edge.includes('e') ? 716 : 680);
      expect(changed.y + changed.height).toBe(edge.includes('s') ? 459 : 415);
    }
    expect(adjustTerminalCard(rect, 'nw', 999, 999, true)).toEqual({
      x: 400,
      y: 251,
      width: 280,
      height: 164,
    });
    expect(adjustTerminalCard(rect, 'se', -999, -999, false)).toMatchObject({
      width: 180,
      height: 88,
    });
    expect(adjustTerminalCard(rect, 'nw', -9999, -9999, true)).toEqual({
      x: -3416,
      y: -3681,
      width: 4096,
      height: 4096,
    });
  });

  it('gives the current edit priority and lets automatic neighbours return when space is freed', () => {
    const slots = terminalCardSlots(1200, sessions.slice(0, 2), launchers);
    const [key, neighbour] = sessions;
    const original = slots.get(key)!;
    const rect = adjustTerminalCard(original, 'se', 95, 40, true);
    const preview = layoutTerminalCards(slots, {}, { key, rect });
    expect(preview.get(key)).toEqual(rect);
    expect(preview.get(neighbour)!.x).toBe(slots.get(neighbour)!.x + 95);
    checkSpacing(preview);
    const saved = commitTerminalCardEdit(preview, {}, key);
    expect(Object.keys(saved)).toEqual([key]);
    expect(layoutTerminalCards(slots, saved)).toEqual(preview);
    expect(layoutTerminalCards(slots, saved, { key, rect: original })).toEqual(slots);
  });

  it('preserves the preview when a profile displaces a previously edited live terminal', () => {
    const slots = terminalCardSlots(960, sessions, launchers);
    const [key] = launchers;
    const original = slots.get(sessions[0])!;
    const manual = { [sessions[0]]: { position: { x: original.x, y: original.y } } };
    const preview = layoutTerminalCards(slots, manual, { key, rect: original });
    expect(preview.get(key)).toEqual(original);
    expect(preview.get(sessions[0])).not.toEqual(original);
    const saved = commitTerminalCardEdit(preview, manual, key);
    expect(layoutTerminalCards(slots, saved)).toEqual(preview);
    checkSpacing(preview);
    checkSpacing(layoutTerminalCards(terminalCardSlots(426, sessions, launchers), saved));
    expect(slots.get(sessions[0])).toEqual(original);
  });

  it('wraps automatic cards below a collision at the canvas edge without constraining free placement', () => {
    const width = 1180;
    const key = sessions[0];
    const slots = terminalCardSlots(width, [key], launchers);
    const rect = adjustTerminalCard(slots.get(key)!, 'se', 74, 41, true);
    const moved = { [launchers[8]]: { position: { x: -850, y: -240 } } };
    const layout = layoutTerminalCards(slots, moved, { key, rect }, width);
    expect(layout.get(launchers[8])).toMatchObject({ x: -850, y: -240 });
    for (const [id, item] of layout) {
      if (id === launchers[8]) continue;
      expect(item.x).toBeGreaterThanOrEqual(0);
      expect(item.y).toBeGreaterThanOrEqual(0);
      expect(item.x + item.width).toBeLessThanOrEqual(width);
    }
    checkSpacing(layout);
  });
});
