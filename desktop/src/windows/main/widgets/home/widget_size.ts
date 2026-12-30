import type { GridItem } from '../../types/grid';

/** Only passed to the renderer. Editors and persistence always receive the original item. */
export type WidgetRenderItem = GridItem & { focused?: boolean; wall?: boolean; openable?: boolean };

export type WidgetSizeTier = 'compact' | 'standard' | 'expanded';

export const HOME_WIDGET_MIN_SPAN = 1;
export const HOME_WIDGET_MAX_SPAN = 12;

export function normalizeWidgetSpan(colSpan: unknown, rowSpan: unknown) {
  const normalize = (value: unknown) => {
    const numeric = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(numeric)) return HOME_WIDGET_MIN_SPAN;
    return Math.min(HOME_WIDGET_MAX_SPAN, Math.max(HOME_WIDGET_MIN_SPAN, Math.floor(numeric)));
  };

  return { colSpan: normalize(colSpan), rowSpan: normalize(rowSpan) };
}

export function resolveWidgetSizeTier(colSpan: number, rowSpan: number): WidgetSizeTier {
  if (colSpan <= 2 && rowSpan <= 2) return 'compact';
  if (colSpan >= 4 && rowSpan >= 3) return 'expanded';
  return 'standard';
}
