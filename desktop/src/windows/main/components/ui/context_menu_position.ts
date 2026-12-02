export interface ContextMenuAnchor {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ContextMenuSize {
  width: number;
  height: number;
}

export interface ContextMenuViewport {
  width: number;
  height: number;
}

export function computeContextMenuPosition(
  anchor: ContextMenuAnchor,
  menu: ContextMenuSize,
  viewport: ContextMenuViewport,
  options: {
    horizontal?: 'left' | 'right';
    vertical?: 'top' | 'bottom';
    gap?: number;
    margin?: number;
  } = {}
) {
  const gap = options.gap ?? 0;
  const margin = options.margin ?? 10;
  const horizontalPreference = options.horizontal ?? 'right';
  const verticalPreference = options.vertical ?? 'bottom';
  const horizontalCandidates = {
    right: anchor.right + gap,
    left: anchor.left - menu.width - gap,
  };
  const verticalCandidates = {
    bottom: anchor.bottom + gap,
    top: anchor.top - menu.height - gap,
  };
  const fitsX = (x: number) => x >= margin && x + menu.width <= viewport.width - margin;
  const fitsY = (y: number) => y >= margin && y + menu.height <= viewport.height - margin;
  const horizontalOther = horizontalPreference === 'right' ? 'left' : 'right';
  const verticalOther = verticalPreference === 'bottom' ? 'top' : 'bottom';

  let horizontal = horizontalPreference;
  if (!fitsX(horizontalCandidates[horizontal])) {
    if (fitsX(horizontalCandidates[horizontalOther])) horizontal = horizontalOther;
    else {
      const available = {
        right: viewport.width - anchor.right - gap - margin,
        left: anchor.left - gap - margin,
      };
      horizontal =
        available[horizontalOther] > available[horizontalPreference]
          ? horizontalOther
          : horizontalPreference;
    }
  }

  let vertical = verticalPreference;
  if (!fitsY(verticalCandidates[vertical])) {
    if (fitsY(verticalCandidates[verticalOther])) vertical = verticalOther;
    else {
      const available = {
        bottom: viewport.height - anchor.bottom - gap - margin,
        top: anchor.top - gap - margin,
      };
      vertical =
        available[verticalOther] > available[verticalPreference]
          ? verticalOther
          : verticalPreference;
    }
  }

  const maxX = Math.max(margin, viewport.width - menu.width - margin);
  const maxY = Math.max(margin, viewport.height - menu.height - margin);

  return {
    x: Math.min(Math.max(horizontalCandidates[horizontal], margin), maxX),
    y: Math.min(Math.max(verticalCandidates[vertical], margin), maxY),
    horizontal,
    vertical,
  };
}
