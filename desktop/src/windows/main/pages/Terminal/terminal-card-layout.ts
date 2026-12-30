import { CARD_SIZE_LIMITS, type AppCardPlacement } from '@/contracts/app_config';
import { findWallPosition, overlaps, type WallRect } from '../../components/CompArea/wallLayout';

export const CARD_GAP = 6;
export const CARD_INSET = 10;
export const CARD_EDGES = ['n', 'e', 's', 'w', 'ne', 'se', 'sw', 'nw'] as const;
export type CardEdge = (typeof CARD_EDGES)[number];

export interface CardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CardPlacements = Record<string, AppCardPlacement>;
export type CardRects = Map<string, CardRect>;

// Live terminals take the larger slots. Launchers fill the space next to an odd
// terminal before starting another row, even when the window is only one tile wide.
export function terminalCardSlots(
  width: number,
  sessionKeys: readonly string[],
  profileKeys: readonly string[],
  fontSize = 16
): CardRects {
  const scale = Math.max(1, fontSize / 16);
  const available = Math.max(1, Math.min(1560, width - 2 * CARD_INSET));
  const columns = Math.max(1, Math.min(6, Math.floor((available + CARD_GAP) / (218 * scale))));
  const step = (available + CARD_GAP) / columns;
  const left = Math.round((width - available) / 2);
  const row = Math.round(126 * scale);
  const slots: CardRects = new Map();

  function place(key: string, col: number, line: number, cols: number, rows: number) {
    slots.set(key, {
      x: left + Math.round(col * step),
      y: CARD_INSET + row * line,
      width: Math.round((col + cols) * step) - Math.round(col * step) - CARD_GAP,
      height: rows * row - CARD_GAP,
    });
  }

  const pair = columns >= 4;
  const split = Math.ceil(columns / 2);
  let line = 0;
  let profile = 0;
  for (let i = 0; i < sessionKeys.length; i++) {
    const hasPair = pair && i + 1 < sessionKeys.length;
    const rows = sessionKeys.length === 1 && columns >= 3 ? 3 : 2;
    const span = hasPair || (columns >= 3 && profile < profileKeys.length) ? split : columns;
    place(sessionKeys[i], 0, line, span, rows);
    if (hasPair) {
      place(sessionKeys[++i], span, line, columns - span, rows);
    } else {
      for (let y = 0; y < rows && profile < profileKeys.length; y++) {
        for (let x = span; x < columns && profile < profileKeys.length; x++) {
          place(profileKeys[profile++], x, line + y, 1, 1);
        }
      }
    }
    line += rows;
  }
  for (let i = 0; profile < profileKeys.length; i++) {
    place(profileKeys[profile++], i % columns, line + Math.floor(i / columns), 1, 1);
  }
  return slots;
}

export function adjustTerminalCard(
  rect: CardRect,
  edge: CardEdge | undefined,
  dx: number,
  dy: number,
  session: boolean
): CardRect {
  const x = Math.round(dx);
  const y = Math.round(dy);
  if (!edge) return { ...rect, x: rect.x + x, y: rect.y + y };
  const { minWidth, minHeight, maxWidth, maxHeight } = CARD_SIZE_LIMITS;
  const horizontal = edge.includes('w') ? -x : edge.includes('e') ? x : 0;
  const vertical = edge.includes('n') ? -y : edge.includes('s') ? y : 0;
  const width = horizontal
    ? Math.min(maxWidth, Math.max(session ? 280 : minWidth, rect.width + horizontal))
    : rect.width;
  const height = vertical
    ? Math.min(maxHeight, Math.max(session ? 164 : minHeight, rect.height + vertical))
    : rect.height;
  return {
    x: edge.includes('w') ? rect.x + rect.width - width : rect.x,
    y: edge.includes('n') ? rect.y + rect.height - height : rect.y,
    width,
    height,
  };
}

export interface CardEdit {
  key: string;
  rect: CardRect;
}

export function layoutTerminalCards(
  slots: CardRects,
  placements: CardPlacements,
  edit?: CardEdit,
  viewportWidth = Infinity
): CardRects {
  if (!edit && !Object.keys(placements).length) return slots;
  const result: CardRects = new Map();
  const occupied: WallRect[] = [];
  const place = (key: string, rect: CardRect, automatic = false) => {
    const candidate = {
      col: rect.x,
      row: rect.y,
      colSpan: rect.width + CARD_GAP,
      rowSpan: rect.height + CARD_GAP,
    };
    let point = findWallPosition(candidate, candidate, occupied);
    // Keep automatic cards in reach with ordinary vertical scrolling. When the
    // nearest free spot crosses a side or the top, flow down the original column.
    if (
      automatic &&
      (point.col < CARD_INSET ||
        point.row < CARD_INSET ||
        point.col + rect.width > viewportWidth - CARD_INSET)
    ) {
      for (const blocker of [...occupied].sort((a, b) => a.row - b.row)) {
        if (overlaps(candidate, blocker)) candidate.row = blocker.row + blocker.rowSpan;
      }
      point = candidate;
    }
    occupied.push({ ...candidate, ...point });
    result.set(key, { ...rect, x: point.col, y: point.row });
  };

  if (edit && slots.has(edit.key)) place(edit.key, edit.rect);
  // Explicit anchors win over automatic positions, regardless of creation order.
  for (const [key, rect] of slots) {
    const placement = placements[key];
    if (placement && !result.has(key)) {
      place(key, { ...rect, ...placement.position, ...placement.size });
    }
  }
  for (const [key, rect] of slots) {
    if (!result.has(key)) place(key, rect, true);
  }
  return result;
}

// Keep the drag preview on release. Automatic neighbours remain responsive and
// return to their original slots as soon as there is room again.
export function commitTerminalCardEdit(
  rects: CardRects,
  placements: CardPlacements,
  editedKey: string
) {
  // Local and SSH profiles load separately. An edit must not erase the other
  // set's saved anchors while those launchers are still being fetched.
  const next: CardPlacements = { ...placements };
  for (const [key, { x, y, width, height }] of rects) {
    if (key === editedKey || placements[key]) {
      next[key] = { position: { x, y }, size: { width, height } };
    }
  }
  return next;
}
